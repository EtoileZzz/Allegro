#import "AppDelegate.h"
#import <LocalAuthentication/LocalAuthentication.h>
#import <QuartzCore/QuartzCore.h>
#import <UserNotifications/UserNotifications.h>

extern void allegro_reload_widgets(void);

@interface AllegroWebView : WKWebView
@end

@implementation AllegroWebView
- (void)magnifyWithEvent:(NSEvent *)event {
    NSPoint pt = [self convertPoint:event.locationInWindow fromView:nil];
    CGFloat yTop = [self isFlipped] ? pt.y : (self.bounds.size.height - pt.y);
    NSString *phase = @"changed";
    if (event.phase == NSEventPhaseBegan) {
        phase = @"began";
    } else if (event.phase == NSEventPhaseEnded || event.phase == NSEventPhaseCancelled) {
        phase = @"ended";
    }
    NSString *js = [NSString stringWithFormat:
        @"if(window.__allegroTrackpadMagnify){window.__allegroTrackpadMagnify(%.6f,%.1f,%.1f,'%@');}",
        (double)event.magnification, (double)pt.x, (double)yTop, phase];
    [self evaluateJavaScript:js completionHandler:nil];
}
@end

static const unsigned long long kMaxImportBytes = 8ULL * 1024ULL * 1024ULL;

@interface AppDelegate ()
@property (nonatomic, assign) BOOL didAutoRequestNotifAuth;
@property (nonatomic, assign) BOOL webViewLoaded;
@property (nonatomic, copy) NSString *pendingOpenView;
@property (nonatomic, copy) NSString *pendingReminderTarget;
@property (nonatomic, strong) NSMutableArray<NSString *> *pendingReminderActions;
@property (nonatomic, assign) NSInteger lastScheduledCount;
@property (nonatomic, assign) long long lastNextAtMs;
@property (nonatomic, copy) NSString *lastScheduleResult;
@end

@implementation AppDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    [self setupMainMenu];
    @try {
        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        center.delegate = self;
        UNNotificationAction *busyAct = [UNNotificationAction actionWithIdentifier:@"allegro_busy"
                                                                              title:@"现在没空"
                                                                            options:UNNotificationActionOptionNone];
        UNNotificationAction *doneAct = [UNNotificationAction actionWithIdentifier:@"allegro_done"
                                                                              title:@"已完成"
                                                                            options:UNNotificationActionOptionNone];
        UNNotificationCategory *catGeneral = [UNNotificationCategory categoryWithIdentifier:@"allegro_reminder"
                                                                                    actions:@[busyAct, doneAct]
                                                                          intentIdentifiers:@[]
                                                                                    options:UNNotificationCategoryOptionNone];
        UNNotificationCategory *catClass = [UNNotificationCategory categoryWithIdentifier:@"allegro_reminder_class"
                                                                                  actions:@[]
                                                                        intentIdentifiers:@[]
                                                                                  options:UNNotificationCategoryOptionNone];
        UNNotificationCategory *catQuiet = [UNNotificationCategory categoryWithIdentifier:@"allegro_reminder_quiet"
                                                                                  actions:@[]
                                                                        intentIdentifiers:@[]
                                                                                  options:UNNotificationCategoryOptionNone];
        [center setNotificationCategories:[NSSet setWithObjects:catGeneral, catClass, catQuiet, nil]];
    } @catch (NSException *ex) { }

    NSRect frame = NSMakeRect(0, 0, 1320, 860);
    NSWindowStyleMask style = NSWindowStyleMaskTitled
                            | NSWindowStyleMaskClosable
                            | NSWindowStyleMaskMiniaturizable
                            | NSWindowStyleMaskResizable;

    self.window = [[NSWindow alloc] initWithContentRect:frame
                                              styleMask:style
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
    self.window.title = @"Allegro · 课表与日程";
    self.window.minSize = NSMakeSize(900, 620);
    self.window.delegate = self;
    [self.window center];

    NSView *contentView = self.window.contentView;

    WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
    config.websiteDataStore = [WKWebsiteDataStore defaultDataStore];
    [config.preferences setValue:@YES forKey:@"allowFileAccessFromFileURLs"];

    WKUserContentController *ucc = [[WKUserContentController alloc] init];
    [ucc addScriptMessageHandler:self name:@"allegroNative"];

    NSString *shimJS =
        @"window.__allegroPlatform = 'macos';\n"
        @"window.chrome = window.chrome || {};\n"
        @"window.chrome.webview = {\n"
        @"  _listeners: [],\n"
        @"  postMessage: function(msg) {\n"
        @"    window.webkit.messageHandlers.allegroNative.postMessage(msg);\n"
        @"  },\n"
        @"  addEventListener: function(event, handler) {\n"
        @"    if (event === 'message') { this._listeners.push(handler); }\n"
        @"  },\n"
        @"  _dispatch: function(data) {\n"
        @"    var ev = { data: data };\n"
        @"    for (var i = 0; i < this._listeners.length; i++) {\n"
        @"      try { this._listeners[i](ev); } catch (e) { console.error(e); }\n"
        @"    }\n"
        @"  }\n"
        @"};\n"
        @"(function() {\n"
        @"  var origFetch = window.fetch;\n"
        @"  var reqSeq = 0;\n"
        @"  window.__macNativePending = {};\n"
        @"  window.__macNativeFetchReply = function(id, res) {\n"
        @"    var p = window.__macNativePending[id];\n"
        @"    if (!p) return;\n"
        @"    delete window.__macNativePending[id];\n"
        @"    if (res.error) {\n"
        @"      p.reject(new TypeError(res.error));\n"
        @"    } else {\n"
        @"      var noBody = (res.status === 204 || res.status === 205 || res.status === 304);\n"
        @"      var response = new Response(noBody ? null : res.body, {\n"
        @"        status: res.status,\n"
        @"        statusText: res.statusText || 'OK',\n"
        @"        headers: res.headers || {}\n"
        @"      });\n"
        @"      p.resolve(response);\n"
        @"    }\n"
        @"  };\n"
        @"  window.fetch = function(input, init) {\n"
        @"    var url = typeof input === 'string' ? input : (input && input.url ? input.url : '');\n"
        @"    if (url.indexOf('http://') === 0 || url.indexOf('https://') === 0) {\n"
        @"      init = init || {};\n"
        @"      var id = 'fetch_' + (++reqSeq);\n"
        @"      var headers = {};\n"
        @"      if (init.headers) {\n"
        @"        if (init.headers instanceof Headers) {\n"
        @"          init.headers.forEach(function(v, k) { headers[k] = v; });\n"
        @"        } else if (typeof init.headers === 'object') {\n"
        @"          for (var k in init.headers) {\n"
        @"            if (Object.prototype.hasOwnProperty.call(init.headers, k)) { headers[k] = init.headers[k]; }\n"
        @"          }\n"
        @"        }\n"
        @"      }\n"
        @"      var bodyStr = (init.body == null) ? '' : String(init.body);\n"
        @"      return new Promise(function(resolve, reject) {\n"
        @"        window.__macNativePending[id] = { resolve: resolve, reject: reject };\n"
        @"        if (init.signal) {\n"
        @"          init.signal.addEventListener('abort', function() {\n"
        @"            if (window.__macNativePending[id]) {\n"
        @"              delete window.__macNativePending[id];\n"
        @"              reject(new DOMException('Aborted', 'AbortError'));\n"
        @"            }\n"
        @"          });\n"
        @"        }\n"
        @"        window.webkit.messageHandlers.allegroNative.postMessage(JSON.stringify({\n"
        @"          id: id,\n"
        @"          method: '__nativeFetch',\n"
        @"          args: [url, init.method || 'GET', headers, bodyStr]\n"
        @"        }));\n"
        @"      });\n"
        @"    }\n"
        @"    return origFetch.apply(this, arguments);\n"
        @"  };\n"
        @"})();\n";

    WKUserScript *userScript = [[WKUserScript alloc] initWithSource:shimJS
                                                      injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                   forMainFrameOnly:YES];
    [ucc addUserScript:userScript];
    config.userContentController = ucc;

    self.webView = [[AllegroWebView alloc] initWithFrame:contentView.bounds configuration:config];
    self.webView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    self.webView.allowsBackForwardNavigationGestures = NO;
    self.webView.allowsMagnification = NO;
    self.webView.navigationDelegate = self;
    self.webView.UIDelegate = self;
    [contentView addSubview:self.webView];

    NSString *resPath = [[NSBundle mainBundle] resourcePath];
    NSString *appDirPath = [resPath stringByAppendingPathComponent:@"app"];
    NSString *indexPath = [appDirPath stringByAppendingPathComponent:@"index.html"];
    NSURL *appDirURL = [NSURL fileURLWithPath:appDirPath isDirectory:YES];
    NSURL *indexURL = [NSURL fileURLWithPath:indexPath isDirectory:NO];
    [self.webView loadFileURL:indexURL allowingReadAccessToURL:appDirURL];

    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

- (void)setupMainMenu {
    NSMenu *mainMenu = [[NSMenu alloc] init];
    NSMenuItem *appMenuItem = [[NSMenuItem alloc] init];
    [mainMenu addItem:appMenuItem];

    NSMenu *appMenu = [[NSMenu alloc] init];
    NSMenuItem *quitItem = [[NSMenuItem alloc] initWithTitle:@"退出 Allegro"
                                                      action:@selector(terminate:)
                                               keyEquivalent:@"q"];
    [appMenu addItem:quitItem];
    [appMenuItem setSubmenu:appMenu];

    NSMenuItem *editMenuItem = [[NSMenuItem alloc] initWithTitle:@"编辑" action:nil keyEquivalent:@""];
    [mainMenu addItem:editMenuItem];
    NSMenu *editMenu = [[NSMenu alloc] initWithTitle:@"编辑"];
    [editMenu addItemWithTitle:@"撤销" action:@selector(undo:) keyEquivalent:@"z"];
    [editMenu addItemWithTitle:@"重做" action:@selector(redo:) keyEquivalent:@"Z"];
    [editMenu addItem:[NSMenuItem separatorItem]];
    [editMenu addItemWithTitle:@"剪切" action:@selector(cut:) keyEquivalent:@"x"];
    [editMenu addItemWithTitle:@"拷贝" action:@selector(copy:) keyEquivalent:@"c"];
    [editMenu addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
    [editMenu addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
    [editMenuItem setSubmenu:editMenu];

    [NSApp setMainMenu:mainMenu];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
    return YES;
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)flag {
    if (!flag && self.window) {
        [self.window makeKeyAndOrderFront:nil];
    }
    return YES;
}

- (void)evalWhenARReady:(NSString *)js attemptsLeft:(NSInteger)attempts {
    if (!self.webView || js.length == 0) { return; }
    [self.webView evaluateJavaScript:@"!!(window.AR && AR.UI && AR.UI.show)" completionHandler:^(id res, NSError *err) {
        BOOL ready = [res isKindOfClass:[NSNumber class]] && [res boolValue];
        if (ready || attempts <= 0) {
            [self.webView evaluateJavaScript:js completionHandler:nil];
            return;
        }
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(150 * NSEC_PER_MSEC)), dispatch_get_main_queue(), ^{
            [self evalWhenARReady:js attemptsLeft:(attempts - 1)];
        });
    }];
}

- (void)flushPendingDeepLinks {
    if (!self.webViewLoaded || !self.webView) { return; }
    NSString *target = self.pendingReminderTarget;
    NSString *view = self.pendingOpenView;
    self.pendingReminderTarget = nil;
    self.pendingOpenView = nil;
    if (self.pendingReminderActions.count > 0) {
        NSArray<NSString *> *acts = [self.pendingReminderActions copy];
        [self.pendingReminderActions removeAllObjects];
        for (NSString *payloadJson in acts) {
            NSString *jsAct = [NSString stringWithFormat:@"try{if(window.AR&&AR.Reminders&&AR.Reminders.onNotificationAction){AR.Reminders.onNotificationAction(%@);}}catch(e){}", payloadJson];
            [self evalWhenARReady:jsAct attemptsLeft:10];
        }
    }
    if (target.length > 0) {
        NSData *jd = [NSJSONSerialization dataWithJSONObject:@[target] options:0 error:nil];
        NSString *arrStr = jd ? [[NSString alloc] initWithData:jd encoding:NSUTF8StringEncoding] : @"[\"\"]";
        NSString *argJson = (arrStr.length >= 2) ? [arrStr substringWithRange:NSMakeRange(1, arrStr.length - 2)] : @"\"\"";
        NSString *js = [NSString stringWithFormat:@"try{if(window.AR&&AR.onOpenReminderTarget){AR.onOpenReminderTarget(%@);}}catch(e){}", argJson];
        [self evalWhenARReady:js attemptsLeft:10];
        return;
    }
    if (view.length > 0) {
        NSString *js = [NSString stringWithFormat:@"try{if(window.AR&&AR.UI&&AR.UI.show){AR.UI.show('%@');}}catch(e){}", view];
        [self evalWhenARReady:js attemptsLeft:10];
    }
}

- (void)application:(NSApplication *)application openURLs:(NSArray<NSURL *> *)urls {
    if (self.window) {
        [self.window makeKeyAndOrderFront:nil];
        [NSApp activateIgnoringOtherApps:YES];
    }
    NSURL *u = urls.firstObject;
    NSString *host = u.host ?: @"today";
    NSString *view = ([host isEqualToString:@"week"] || [host isEqualToString:@"settings"] || [host isEqualToString:@"import"] || [host isEqualToString:@"custom"]) ? host : @"today";
    self.pendingOpenView = view;
    if (self.webViewLoaded) {
        [self flushPendingDeepLinks];
    }
}

- (void)windowDidResize:(NSNotification *)notification {
    [self postEvent:@{@"event": @"resize"}];
}

/* ── WKNavigationDelegate & WKUIDelegate ─────────────────────────────── */

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    self.webViewLoaded = YES;
    [self flushPendingDeepLinks];
}

- (void)webView:(WKWebView *)webView
decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction
decisionHandler:(void (^)(WKNavigationActionPolicy))decisionHandler {
    NSURL *url = navigationAction.request.URL;
    if (navigationAction.navigationType == WKNavigationTypeLinkActivated &&
        ([url.scheme isEqualToString:@"http"] || [url.scheme isEqualToString:@"https"])) {
        [[NSWorkspace sharedWorkspace] openURL:url];
        decisionHandler(WKNavigationActionPolicyCancel);
        return;
    }
    decisionHandler(WKNavigationActionPolicyAllow);
}

- (void)webView:(WKWebView *)webView
runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
initiatedByFrame:(WKFrameInfo *)frame
completionHandler:(void (^)(NSArray<NSURL *> * _Nullable))completionHandler {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
    panel.canChooseFiles = YES;
    panel.canChooseDirectories = NO;
    if (@available(macOS 10.15, *)) {
        panel.canChooseDirectories = parameters.allowsDirectories;
    }
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        if (result == NSModalResponseOK) {
            completionHandler(panel.URLs);
        } else {
            completionHandler(nil);
        }
    }];
}

/* ── JS ↔ Native Message Bridge ─────────────────────────────────────── */

- (void)postEvent:(NSDictionary *)payload {
    if (!payload || !self.webView) { return; }
    NSError *err = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:&err];
    if (!data || err) { return; }
    NSString *jsonStr = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    NSString *js = [NSString stringWithFormat:@"if(window.chrome&&window.chrome.webview&&window.chrome.webview._dispatch){window.chrome.webview._dispatch(%@);}", jsonStr];
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.webView evaluateJavaScript:js completionHandler:nil];
    });
}

- (void)replyToId:(NSString *)msgId result:(id)result error:(NSString *)error {
    if (msgId.length == 0) { return; }
    NSMutableDictionary *payload = [NSMutableDictionary dictionary];
    payload[@"replyTo"] = msgId;
    if (error.length > 0) {
        payload[@"error"] = error;
    } else {
        payload[@"result"] = result ?: [NSNull null];
    }
    [self postEvent:payload];
}

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    NSDictionary *msg = nil;
    if ([message.body isKindOfClass:[NSString class]]) {
        NSData *data = [(NSString *)message.body dataUsingEncoding:NSUTF8StringEncoding];
        if (data) {
            id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            if ([obj isKindOfClass:[NSDictionary class]]) { msg = (NSDictionary *)obj; }
        }
    } else if ([message.body isKindOfClass:[NSDictionary class]]) {
        msg = (NSDictionary *)message.body;
    }
    if (!msg) { return; }

    NSString *msgId = [msg[@"id"] isKindOfClass:[NSString class]] ? msg[@"id"] : nil;
    NSString *method = [msg[@"method"] isKindOfClass:[NSString class]] ? msg[@"method"] : @"";
    NSArray *args = [msg[@"args"] isKindOfClass:[NSArray class]] ? msg[@"args"] : @[];

    if ([method isEqualToString:@"__nativeFetch"]) {
        [self handleNativeFetch:args msgId:msgId];
        return;
    }

    [self dispatchMethod:method args:args msgId:msgId];
}

- (NSString *)strArg:(NSArray *)args at:(NSUInteger)idx {
    if (!args || idx >= args.count) { return @""; }
    id v = args[idx];
    if (!v || v == [NSNull null]) { return @""; }
    if ([v isKindOfClass:[NSString class]]) { return (NSString *)v; }
    return [v description];
}

- (BOOL)boolArg:(NSArray *)args at:(NSUInteger)idx {
    if (!args || idx >= args.count) { return NO; }
    id v = args[idx];
    if (!v || v == [NSNull null]) { return NO; }
    if ([v isKindOfClass:[NSNumber class]]) { return [v boolValue]; }
    return [[v description] boolValue];
}

- (long long)longArg:(NSArray *)args at:(NSUInteger)idx {
    if (!args || idx >= args.count) { return 0; }
    id v = args[idx];
    if (!v || v == [NSNull null]) { return 0; }
    if ([v isKindOfClass:[NSNumber class]]) { return [v longLongValue]; }
    return [[v description] longLongValue];
}

- (void)dispatchMethod:(NSString *)method args:(NSArray *)args msgId:(NSString *)msgId {
    NSString *m = [method lowercaseString];

    if ([m isEqualToString:@"platform"]) {
        [self replyToId:msgId result:@"macos" error:nil];
    } else if ([m isEqualToString:@"sdkint"]) {
        [self replyToId:msgId result:@0 error:nil];
    } else if ([m isEqualToString:@"devicename"]) {
        NSString *name = [[NSHost currentHost] localizedName] ?: @"Mac";
        [self replyToId:msgId result:name error:nil];
    } else if ([m isEqualToString:@"appversion"]) {
        NSString *ver = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleShortVersionString"] ?: @"0.5.6";
        [self replyToId:msgId result:ver error:nil];
    } else if ([m isEqualToString:@"vibrate"]) {
        NSString *kind = [self strArg:args at:0];
        if (@available(macOS 10.11, *)) {
            NSHapticFeedbackPattern pat = NSHapticFeedbackPatternGeneric;
            if ([kind isEqualToString:@"light"] || [kind isEqualToString:@"tap"]) {
                pat = NSHapticFeedbackPatternAlignment;
            } else if ([kind isEqualToString:@"check"] || [kind isEqualToString:@"medium"] || [kind isEqualToString:@"heavy"]) {
                pat = NSHapticFeedbackPatternLevelChange;
            }
            [[NSHapticFeedbackManager defaultPerformer] performFeedbackPattern:pat performanceTime:NSHapticFeedbackPerformanceTimeNow];
        }
        [self replyToId:msgId result:nil error:nil];
    } else if ([m isEqualToString:@"toast"]) {
        [self replyToId:msgId result:nil error:nil];
    } else if ([m isEqualToString:@"canhandle"]) {
        [self replyToId:msgId result:@YES error:nil];
    } else if ([m isEqualToString:@"beep"]) {
        if ([[self strArg:args at:0] isEqualToString:@"warn"]) {
            NSBeep();
        }
        [self replyToId:msgId result:@"ok" error:nil];
    } else if ([m isEqualToString:@"copy"]) {
        NSPasteboard *pb = [NSPasteboard generalPasteboard];
        [pb clearContents];
        [pb setString:[self strArg:args at:0] forType:NSPasteboardTypeString];
        [self replyToId:msgId result:@"ok" error:nil];
    } else if ([m isEqualToString:@"sharetext"]) {
        NSPasteboard *pb = [NSPasteboard generalPasteboard];
        [pb clearContents];
        [pb setString:[self strArg:args at:1] forType:NSPasteboardTypeString];
        [self replyToId:msgId result:@"copied" error:nil];
    } else if ([m isEqualToString:@"openurl"]) {
        NSURL *u = [NSURL URLWithString:[self strArg:args at:0]];
        if (u) { [[NSWorkspace sharedWorkspace] openURL:u]; }
        [self replyToId:msgId result:@"ok" error:nil];
    } else if ([m isEqualToString:@"openmap"]) {
        NSString *pref = [self strArg:args at:0];
        NSString *kw = [self strArg:args at:1];
        NSString *webFallback = [self strArg:args at:2];
        NSString *urlStr = webFallback;
        if (urlStr.length == 0) {
            NSString *q = [kw stringByAddingPercentEncodingWithAllowedCharacters:[NSCharacterSet URLQueryAllowedCharacterSet]] ?: @"";
            if ([pref isEqualToString:@"baidu"]) {
                urlStr = [NSString stringWithFormat:@"https://map.baidu.com/search/%@", q];
            } else if ([pref isEqualToString:@"google"]) {
                urlStr = [NSString stringWithFormat:@"https://maps.google.com/?q=%@", q];
            } else {
                urlStr = [NSString stringWithFormat:@"https://uri.amap.com/search?keyword=%@", q];
            }
        }
        NSURL *u = [NSURL URLWithString:urlStr];
        if (u) { [[NSWorkspace sharedWorkspace] openURL:u]; }
        [self replyToId:msgId result:urlStr error:nil];
    } else if ([m isEqualToString:@"setalarm"]) {
        int hh = (int)[self longArg:args at:0];
        int mm = (int)[self longArg:args at:1];
        NSString *msg = [self strArg:args at:2];
        NSString *txt = [NSString stringWithFormat:@"%02d:%02d%@", hh, mm, msg.length ? [@" " stringByAppendingString:msg] : @""];
        NSPasteboard *pb = [NSPasteboard generalPasteboard];
        [pb clearContents];
        [pb setString:txt forType:NSPasteboardTypeString];
        [self replyToId:msgId result:[NSString stringWithFormat:@"macOS 无系统闹钟接口，已复制「%@」，可添加到系统「时钟」应用。", txt] error:nil];
    } else if ([m isEqualToString:@"addcalendarevent"]) {
        [self handleAddCalendarEvent:args msgId:msgId];
    } else if ([m isEqualToString:@"exporttext"]) {
        [self handleExportText:args msgId:msgId];
    } else if ([m isEqualToString:@"importtext"]) {
        [self handleImportText:msgId];
    } else if ([m isEqualToString:@"sharefile"]) {
        [self handleShareFile:args msgId:msgId];
    } else if ([m isEqualToString:@"saveimage"]) {
        [self handleSaveImage:args msgId:msgId];
    } else if ([m isEqualToString:@"shareimage"]) {
        [self handleShareImage:args msgId:msgId];
    } else if ([m isEqualToString:@"beginbinaryfile"]) {
        [self handleBeginBinaryFile:args msgId:msgId];
    } else if ([m isEqualToString:@"writebinarychunk"]) {
        [self handleWriteBinaryChunk:args msgId:msgId];
    } else if ([m isEqualToString:@"finishbinaryfile"]) {
        [self handleFinishBinaryFile:args msgId:msgId];
    } else if ([m isEqualToString:@"listexports"]) {
        [self handleListExports:msgId];
    } else if ([m isEqualToString:@"readtexturi"]) {
        [self handleReadTextUri:args msgId:msgId];
    } else if ([m isEqualToString:@"setsystembars"] || [m isEqualToString:@"setbackdrop"]) {
        [self replyToId:msgId result:@"ok" error:nil];
    } else if ([m isEqualToString:@"notify"]) {
        [self handleNotifyTitle:[self strArg:args at:0] body:[self strArg:args at:1] msgId:msgId];
    } else if ([m isEqualToString:@"sendquietnotification"]) {
        [self handleSendQuietTitle:[self strArg:args at:0] body:[self strArg:args at:1] msgId:msgId];
    } else if ([m isEqualToString:@"schedulereminders"]) {
        [self handleScheduleReminders:[self strArg:args at:0] msgId:msgId];
    } else if ([m isEqualToString:@"cancelreminders"]) {
        [self handleCancelReminders:msgId];
    } else if ([m isEqualToString:@"requestnotificationpermission"]) {
        [self handleRequestNotifPermission:msgId];
    } else if ([m isEqualToString:@"reminderdiagnostics"]) {
        [self handleReminderDiagnostics:msgId];
    } else if ([m isEqualToString:@"opennotificationsettings"]) {
        [self handleOpenNotificationSettings:msgId];
    } else if ([m isEqualToString:@"syncwidget"]) {
        [self handleSyncWidget:[self strArg:args at:0] msgId:msgId];
    } else if ([m isEqualToString:@"widgetdiagnostics"]) {
        [self handleWidgetDiagnostics:msgId];
    } else if ([m isEqualToString:@"setwidgetappearance"]) {
        [self replyToId:msgId result:@YES error:nil];
    } else if ([m isEqualToString:@"setautostart"]) {
        [self replyToId:msgId result:@"unsupported" error:nil];
    } else if ([m isEqualToString:@"getautostart"]) {
        [self replyToId:msgId result:@"false" error:nil];
    } else if ([m isEqualToString:@"canbiometric"]) {
        LAContext *ctx = [[LAContext alloc] init];
        NSError *laErr = nil;
        BOOL ok = [ctx canEvaluatePolicy:LAPolicyDeviceOwnerAuthentication error:&laErr];
        [self replyToId:msgId result:@(ok) error:nil];
    } else if ([m isEqualToString:@"biometricverify"]) {
        NSString *reason = [self strArg:args at:0];
        if (reason.length == 0) { reason = @"验证身份以解锁 Whisper"; }
        LAContext *ctx = [[LAContext alloc] init];
        NSError *laErr = nil;
        if (![ctx canEvaluatePolicy:LAPolicyDeviceOwnerAuthentication error:&laErr]) {
            [self replyToId:msgId result:@NO error:nil];
            return;
        }
        [ctx evaluatePolicy:LAPolicyDeviceOwnerAuthentication
            localizedReason:reason
                      reply:^(BOOL success, NSError * _Nullable evalErr) {
            [self replyToId:msgId result:@(success) error:nil];
        }];
    } else if ([m isEqualToString:@"exitapp"]) {
        [self replyToId:msgId result:@"ok" error:nil];
        dispatch_async(dispatch_get_main_queue(), ^{ [NSApp terminate:nil]; });
    } else {
        [self replyToId:msgId result:nil error:nil];
    }
}

/* ── Native Fetch CORS Proxy ─────────────────────────────────────────── */

- (void)handleNativeFetch:(NSArray *)args msgId:(NSString *)msgId {
    NSString *urlStr = [self strArg:args at:0];
    NSString *method = [self strArg:args at:1];
    if (method.length == 0) { method = @"GET"; }
    NSDictionary *reqHeaders = (args.count > 2 && [args[2] isKindOfClass:[NSDictionary class]]) ? args[2] : @{};
    NSString *bodyStr = [self strArg:args at:3];

    NSURL *url = [NSURL URLWithString:urlStr];
    if (!url) {
        [self sendNativeFetchReply:msgId status:0 text:@"" headers:@{} error:@"Invalid URL"];
        return;
    }

    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url
                                                       cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                   timeoutInterval:30.0];
    req.HTTPMethod = method;
    [reqHeaders enumerateKeysAndObjectsUsingBlock:^(id key, id val, BOOL *stop) {
        if ([key isKindOfClass:[NSString class]] && val != [NSNull null]) {
            [req setValue:[val description] forHTTPHeaderField:(NSString *)key];
        }
    }];
    [req setValue:@"https://abbeyroad.local" forHTTPHeaderField:@"Origin"];

    if (bodyStr.length > 0 && ![method isEqualToString:@"GET"] && ![method isEqualToString:@"HEAD"]) {
        req.HTTPBody = [bodyStr dataUsingEncoding:NSUTF8StringEncoding];
    }

    NSURLSessionDataTask *task = [[NSURLSession sharedSession] dataTaskWithRequest:req
        completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
            if (error) {
                [self sendNativeFetchReply:msgId status:0 text:@"" headers:@{} error:error.localizedDescription];
                return;
            }
            NSHTTPURLResponse *http = [response isKindOfClass:[NSHTTPURLResponse class]] ? (NSHTTPURLResponse *)response : nil;
            NSInteger status = http ? http.statusCode : 200;
            NSMutableDictionary *respHeaders = [NSMutableDictionary dictionary];
            if (http && http.allHeaderFields) {
                [http.allHeaderFields enumerateKeysAndObjectsUsingBlock:^(id k, id v, BOOL *stop) {
                    if ([k isKindOfClass:[NSString class]] && v) {
                        respHeaders[[(NSString *)k lowercaseString]] = [v description];
                    }
                }];
            }
            NSString *text = data ? ([[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] ?: @"") : @"";
            [self sendNativeFetchReply:msgId status:status text:text headers:respHeaders error:nil];
        }];
    [task resume];
}

- (void)sendNativeFetchReply:(NSString *)msgId
                      status:(NSInteger)status
                        text:(NSString *)text
                     headers:(NSDictionary *)headers
                       error:(NSString *)error {
    NSMutableDictionary *res = [NSMutableDictionary dictionary];
    if (error.length > 0) {
        res[@"error"] = error;
    } else {
        res[@"status"] = @(status);
        res[@"statusText"] = [NSHTTPURLResponse localizedStringForStatusCode:status] ?: @"OK";
        res[@"headers"] = headers ?: @{};
        res[@"body"] = text ?: @"";
    }
    NSError *jsonErr = nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:res options:0 error:&jsonErr];
    if (!data || jsonErr) { return; }
    NSString *jsonStr = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    NSString *escapedId = [msgId stringByReplacingOccurrencesOfString:@"'" withString:@"\\'"];
    NSString *js = [NSString stringWithFormat:@"if(window.__macNativeFetchReply){window.__macNativeFetchReply('%@', %@);}", escapedId, jsonStr];
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.webView evaluateJavaScript:js completionHandler:nil];
    });
}

/* ── File / Calendar / Image / Notification Helpers ──────────────────── */

- (NSMutableDictionary *)binaryDraftsMap {
    static NSMutableDictionary *dict = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{ dict = [NSMutableDictionary dictionary]; });
    return dict;
}

- (void)handleBeginBinaryFile:(NSArray *)args msgId:(NSString *)msgId {
    NSString *name = [self safeFileName:[self strArg:args at:0] fallback:@"pocket-file"];
    NSString *dir = [NSTemporaryDirectory() stringByAppendingPathComponent:@"AllegroPocket"];
    [[NSFileManager defaultManager] createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
    NSString *tok = [NSString stringWithFormat:@"bf_%lld_%u", (long long)([[NSDate date] timeIntervalSince1970] * 1000.0), arc4random_uniform(9999)];
    NSString *path = [dir stringByAppendingPathComponent:[NSString stringWithFormat:@"%@_%@", tok, name]];
    [[NSFileManager defaultManager] createFileAtPath:path contents:[NSData data] attributes:nil];
    NSFileHandle *fh = [NSFileHandle fileHandleForWritingAtPath:path];
    if (!fh) {
        [self replyToId:msgId result:@"error:cannot_open" error:nil];
        return;
    }
    NSMutableDictionary *draft = [NSMutableDictionary dictionaryWithObjectsAndKeys:
        path, @"path", name, @"name", fh, @"fh", nil];
    [self binaryDraftsMap][tok] = draft;
    [self replyToId:msgId result:tok error:nil];
}

- (void)handleWriteBinaryChunk:(NSArray *)args msgId:(NSString *)msgId {
    NSString *tok = [self strArg:args at:0];
    NSString *b64 = [self strArg:args at:1];
    NSMutableDictionary *draft = [self binaryDraftsMap][tok];
    NSFileHandle *fh = draft[@"fh"];
    if (!fh) { [self replyToId:msgId result:@NO error:nil]; return; }
    NSData *chunk = [[NSData alloc] initWithBase64EncodedString:b64 options:NSDataBase64DecodingIgnoreUnknownCharacters];
    if (chunk && chunk.length > 0) { [fh writeData:chunk]; }
    [self replyToId:msgId result:@YES error:nil];
}

- (void)handleFinishBinaryFile:(NSArray *)args msgId:(NSString *)msgId {
    NSString *tok = [self strArg:args at:0];
    NSString *mode = [self strArg:args at:1];
    NSMutableDictionary *draft = [self binaryDraftsMap][tok];
    if (!draft) { [self replyToId:msgId result:@"error" error:nil]; return; }
    [[self binaryDraftsMap] removeObjectForKey:tok];
    NSFileHandle *fh = draft[@"fh"];
    if (fh) { [fh closeFile]; }
    NSString *path = draft[@"path"];
    NSString *name = draft[@"name"] ?: @"pocket-file";
    dispatch_async(dispatch_get_main_queue(), ^{
        if ([mode isEqualToString:@"save"]) {
            NSSavePanel *panel = [NSSavePanel savePanel];
            panel.nameFieldStringValue = name;
            [panel beginWithCompletionHandler:^(NSModalResponse resp) {
                if (resp == NSModalResponseOK && panel.URL) {
                    [[NSFileManager defaultManager] removeItemAtURL:panel.URL error:nil];
                    [[NSFileManager defaultManager] copyItemAtPath:path toPath:panel.URL.path error:nil];
                }
                [self replyToId:msgId result:@"ok" error:nil];
            }];
            return;
        }
        NSURL *u = [NSURL fileURLWithPath:path];
        if (u) { [[NSWorkspace sharedWorkspace] openURL:u]; }
        [self replyToId:msgId result:@"ok" error:nil];
    });
}

- (NSString *)safeFileName:(NSString *)name fallback:(NSString *)fallback {
    if (name.length == 0) { return fallback; }
    NSString *s = [[name stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]]
                   stringByReplacingOccurrencesOfString:@"\\" withString:@"/"];
    NSString *last = [s lastPathComponent];
    last = [last stringByReplacingOccurrencesOfString:@".." withString:@""];
    NSMutableString *clean = [NSMutableString stringWithCapacity:last.length];
    NSCharacterSet *bad = [NSCharacterSet characterSetWithCharactersInString:@":*?\"<>|/\0"];
    for (NSUInteger i = 0; i < last.length; i++) {
        unichar c = [last characterAtIndex:i];
        if (c < 0x20 || [bad characterIsMember:c]) { continue; }
        [clean appendFormat:@"%C", c];
    }
    NSString *trimmed = [clean stringByTrimmingCharactersInSet:[NSCharacterSet characterSetWithCharactersInString:@". "]];
    return trimmed.length > 0 ? trimmed : fallback;
}

- (NSString *)icsEscape:(NSString *)s {
    if (s.length == 0) { return @""; }
    NSString *out = [s stringByReplacingOccurrencesOfString:@"\\" withString:@"\\\\"];
    out = [out stringByReplacingOccurrencesOfString:@";" withString:@"\\;"];
    out = [out stringByReplacingOccurrencesOfString:@"," withString:@"\\,"];
    out = [out stringByReplacingOccurrencesOfString:@"\r\n" withString:@"\\n"];
    out = [out stringByReplacingOccurrencesOfString:@"\n" withString:@"\\n"];
    return out;
}

- (void)handleAddCalendarEvent:(NSArray *)args msgId:(NSString *)msgId {
    NSString *title = [self strArg:args at:0];
    NSString *location = [self strArg:args at:1];
    NSString *desc = [self strArg:args at:2];
    long long beginMs = [self longArg:args at:3];
    long long endMs = [self longArg:args at:4];
    if (beginMs <= 0) {
        [self replyToId:msgId result:@"时间无效" error:nil];
        return;
    }
    if (endMs <= beginMs) { endMs = beginMs + 45LL * 60LL * 1000LL; }

    NSDate *startDate = [NSDate dateWithTimeIntervalSince1970:(double)beginMs / 1000.0];
    NSDate *endDate = [NSDate dateWithTimeIntervalSince1970:(double)endMs / 1000.0];

    NSDateFormatter *localFmt = [[NSDateFormatter alloc] init];
    localFmt.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
    localFmt.dateFormat = @"yyyyMMdd'T'HHmmss";

    NSDateFormatter *utcFmt = [[NSDateFormatter alloc] init];
    utcFmt.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
    utcFmt.timeZone = [NSTimeZone timeZoneWithAbbreviation:@"UTC"];
    utcFmt.dateFormat = @"yyyyMMdd'T'HHmmss'Z'";

    long long ts = (long long)[[NSDate date] timeIntervalSince1970];
    NSMutableString *ics = [NSMutableString string];
    [ics appendString:@"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Allegro//Schedule//CN\r\nCALSCALE:GREGORIAN\r\nBEGIN:VEVENT\r\n"];
    [ics appendFormat:@"UID:%lld@allegro\r\n", ts];
    [ics appendFormat:@"DTSTAMP:%@\r\n", [utcFmt stringFromDate:[NSDate date]]];
    [ics appendFormat:@"DTSTART:%@\r\n", [localFmt stringFromDate:startDate]];
    [ics appendFormat:@"DTEND:%@\r\n", [localFmt stringFromDate:endDate]];
    [ics appendFormat:@"SUMMARY:%@\r\n", [self icsEscape:title]];
    [ics appendFormat:@"LOCATION:%@\r\n", [self icsEscape:location]];
    [ics appendFormat:@"DESCRIPTION:%@\r\n", [self icsEscape:desc]];
    [ics appendFormat:@"BEGIN:VALARM\r\nTRIGGER:-PT15M\r\nACTION:DISPLAY\r\nDESCRIPTION:%@\r\nEND:VALARM\r\n", [self icsEscape:title]];
    [ics appendString:@"END:VEVENT\r\nEND:VCALENDAR\r\n"];

    NSString *path = [NSTemporaryDirectory() stringByAppendingPathComponent:[NSString stringWithFormat:@"Allegro-%lld.ics", ts]];
    [ics writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
    [[NSWorkspace sharedWorkspace] openURL:[NSURL fileURLWithPath:path]];
    [self replyToId:msgId result:@"ics" error:nil];
}

- (void)handleExportText:(NSArray *)args msgId:(NSString *)msgId {
    NSString *fileName = [self safeFileName:[self strArg:args at:0] fallback:@"Allegro-backup.json"];
    NSString *content = [self strArg:args at:1];

    NSSavePanel *panel = [NSSavePanel savePanel];
    panel.title = @"导出 Allegro 数据";
    panel.nameFieldStringValue = fileName;
    panel.canCreateDirectories = YES;

    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        if (result != NSModalResponseOK || !panel.URL) {
            [self replyToId:msgId result:@"cancelled" error:nil];
            return;
        }
        NSError *err = nil;
        [content writeToURL:panel.URL atomically:YES encoding:NSUTF8StringEncoding error:&err];
        if (err) {
            [self replyToId:msgId result:[@"导出失败：" stringByAppendingString:err.localizedDescription] error:nil];
            return;
        }
        [self postEvent:@{@"event": @"exported", @"name": panel.URL.lastPathComponent ?: fileName}];
        [self replyToId:msgId result:panel.URL.path error:nil];
    }];
}

- (void)handleImportText:(NSString *)msgId {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.title = @"导入 Allegro 数据";
    panel.canChooseFiles = YES;
    panel.canChooseDirectories = NO;
    panel.allowsMultipleSelection = NO;

    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        if (result != NSModalResponseOK || !panel.URL) {
            [self replyToId:msgId result:@"cancelled" error:nil];
            return;
        }
        NSError *err = nil;
        NSDictionary *attrs = [[NSFileManager defaultManager] attributesOfItemAtPath:panel.URL.path error:&err];
        unsigned long long size = [attrs fileSize];
        if (size > kMaxImportBytes) {
            [self replyToId:msgId result:@"文件太大，最多支持 8 MB；请先精简后再导入。" error:nil];
            return;
        }
        NSString *text = [NSString stringWithContentsOfURL:panel.URL encoding:NSUTF8StringEncoding error:&err];
        if (!text) {
            [self replyToId:msgId result:[@"读取失败：" stringByAppendingString:(err.localizedDescription ?: @"")] error:nil];
            return;
        }
        [self postEvent:@{@"event": @"fileText", @"text": text, @"name": panel.URL.lastPathComponent ?: @"import.json"}];
        [self replyToId:msgId result:panel.URL.path error:nil];
    }];
}

- (NSString *)downloadsDir {
    NSArray<NSString *> *dirs = NSSearchPathForDirectoriesInDomains(NSDownloadsDirectory, NSUserDomainMask, YES);
    return dirs.firstObject ?: [NSHomeDirectory() stringByAppendingPathComponent:@"Downloads"];
}

- (void)handleShareFile:(NSArray *)args msgId:(NSString *)msgId {
    NSString *name = [self safeFileName:[self strArg:args at:0] fallback:@"Allegro-backup.json"];
    NSString *content = [self strArg:args at:1];
    NSString *dir = [self downloadsDir];
    [[NSFileManager defaultManager] createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
    NSString *dest = [dir stringByAppendingPathComponent:name];
    NSError *err = nil;
    [content writeToFile:dest atomically:YES encoding:NSUTF8StringEncoding error:&err];

    NSPasteboard *pb = [NSPasteboard generalPasteboard];
    [pb clearContents];
    [pb setString:content forType:NSPasteboardTypeString];

    if (err) {
        [self replyToId:msgId result:@"已复制内容，粘贴到微信发送即可" error:nil];
    } else {
        [self replyToId:msgId result:[@"已存到「下载」目录并复制了内容，可拖进微信发送：" stringByAppendingString:name] error:nil];
    }
}

- (NSData *)decodeDataUrl:(NSString *)dataUrl {
    if (dataUrl.length == 0) { return nil; }
    NSRange comma = [dataUrl rangeOfString:@","];
    NSString *b64 = (comma.location != NSNotFound) ? [dataUrl substringFromIndex:comma.location + 1] : dataUrl;
    return [[NSData alloc] initWithBase64EncodedString:b64 options:NSDataBase64DecodingIgnoreUnknownCharacters];
}

- (void)handleSaveImage:(NSArray *)args msgId:(NSString *)msgId {
    NSString *fileName = [self safeFileName:[self strArg:args at:0] fallback:@"whisper-card.png"];
    NSData *bytes = [self decodeDataUrl:[self strArg:args at:1]];
    if (bytes.length == 0) {
        [self replyToId:msgId result:@"图片数据无效" error:nil];
        return;
    }

    NSSavePanel *panel = [NSSavePanel savePanel];
    panel.title = @"保存日记图片";
    panel.nameFieldStringValue = fileName;
    panel.canCreateDirectories = YES;

    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        if (result != NSModalResponseOK || !panel.URL) {
            [self replyToId:msgId result:@"cancelled" error:nil];
            return;
        }
        NSError *err = nil;
        [bytes writeToURL:panel.URL options:NSDataWritingAtomic error:&err];
        if (err) {
            [self replyToId:msgId result:[@"保存失败：" stringByAppendingString:err.localizedDescription] error:nil];
            return;
        }
        [self replyToId:msgId result:[@"图片已保存：" stringByAppendingString:(panel.URL.lastPathComponent ?: fileName)] error:nil];
    }];
}

- (void)handleShareImage:(NSArray *)args msgId:(NSString *)msgId {
    NSString *name = [self safeFileName:[self strArg:args at:0] fallback:@"whisper-card.png"];
    NSData *bytes = [self decodeDataUrl:[self strArg:args at:1]];
    if (bytes.length == 0) {
        [self replyToId:msgId result:@"图片数据无效" error:nil];
        return;
    }

    NSString *dir = [self downloadsDir];
    [[NSFileManager defaultManager] createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
    NSString *dest = [dir stringByAppendingPathComponent:name];
    BOOL saved = [bytes writeToFile:dest atomically:YES];

    NSImage *img = [[NSImage alloc] initWithData:bytes];
    if (img) {
        NSPasteboard *pb = [NSPasteboard generalPasteboard];
        [pb clearContents];
        [pb writeObjects:@[img]];
    }
    NSString *res = saved ? [@"已存到「下载」并复制图片到剪贴板：" stringByAppendingString:name] : @"已复制图片到剪贴板";
    [self replyToId:msgId result:res error:nil];
}

- (void)handleListExports:(NSString *)msgId {
    NSString *dir = [self downloadsDir];
    NSFileManager *fm = [NSFileManager defaultManager];
    NSArray<NSString *> *items = [fm contentsOfDirectoryAtPath:dir error:nil] ?: @[];
    NSMutableArray<NSString *> *matched = [NSMutableArray array];
    for (NSString *name in items) {
        if ([[name pathExtension].lowercaseString isEqualToString:@"json"] &&
            ([name hasPrefix:@"Allegro"] || [name hasPrefix:@"AbbeyRoad"])) {
            [matched addObject:name];
        }
    }
    [matched sortUsingComparator:^NSComparisonResult(NSString *a, NSString *b) {
        return [b compare:a];
    }];

    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    NSUInteger limit = MIN(matched.count, 30);
    for (NSUInteger i = 0; i < limit; i++) {
        NSString *name = matched[i];
        NSString *full = [dir stringByAppendingPathComponent:name];
        NSDictionary *attrs = [fm attributesOfItemAtPath:full error:nil];
        unsigned long long size = [attrs fileSize];
        NSDate *mod = [attrs fileModificationDate] ?: [NSDate date];
        long long modMs = (long long)([mod timeIntervalSince1970] * 1000.0);
        [out addObject:@{
            @"name": name,
            @"uri": full,
            @"size": @(size),
            @"modified": @(modMs)
        }];
    }
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:out options:0 error:nil];
    NSString *jsonStr = jsonData ? [[NSString alloc] initWithData:jsonData encoding:NSUTF8StringEncoding] : @"[]";
    [self replyToId:msgId result:jsonStr error:nil];
}

- (void)handleReadTextUri:(NSArray *)args msgId:(NSString *)msgId {
    NSString *path = [self strArg:args at:0];
    if (path.length == 0 || ![[NSFileManager defaultManager] fileExistsAtPath:path]) {
        [self replyToId:msgId result:@"" error:nil];
        return;
    }
    NSDictionary *attrs = [[NSFileManager defaultManager] attributesOfItemAtPath:path error:nil];
    if ([attrs fileSize] > kMaxImportBytes) {
        [self replyToId:msgId result:@"" error:nil];
        return;
    }
    NSString *text = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil] ?: @"";
    [self replyToId:msgId result:text error:nil];
}

- (void)handleNotifyTitle:(NSString *)title body:(NSString *)body msgId:(NSString *)msgId {
    @try {
        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound)
                              completionHandler:^(BOOL granted, NSError *error) {
            if (!granted || error) { return; }
            UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
            content.title = title.length ? title : @"Allegro";
            content.body = body ?: @"";
            content.sound = [UNNotificationSound defaultSound];
            UNNotificationRequest *req = [UNNotificationRequest requestWithIdentifier:[[NSUUID UUID] UUIDString]
                                                                              content:content
                                                                              trigger:nil];
            [center addNotificationRequest:req withCompletionHandler:nil];
        }];
    } @catch (NSException *ex) {
    }
    [self replyToId:msgId result:@"ok" error:nil];
}

- (void)handleSendQuietTitle:(NSString *)title body:(NSString *)body msgId:(NSString *)msgId {
    @try {
        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
        content.title = title.length ? title : @"已重新安排提醒";
        content.body = body ?: @"";
        content.sound = nil;
        content.categoryIdentifier = @"allegro_reminder_quiet";
        if (@available(macOS 12.0, *)) {
            content.interruptionLevel = UNNotificationInterruptionLevelPassive;
        }
        NSString *sid = [@"allegro_quiet_" stringByAppendingString:[[NSUUID UUID] UUIDString]];
        UNNotificationRequest *req = [UNNotificationRequest requestWithIdentifier:sid content:content trigger:nil];
        [center addNotificationRequest:req withCompletionHandler:nil];
    } @catch (NSException *ex) { }
    [self replyToId:msgId result:@"ok" error:nil];
}

- (void)handleRequestNotifPermission:(NSString *)msgId {
    @try {
        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge)
                              completionHandler:^(BOOL granted, NSError *error) {
            [self replyToId:msgId result:(granted ? @"granted" : @"denied") error:nil];
        }];
    } @catch (NSException *ex) {
        [self replyToId:msgId result:@"error" error:nil];
    }
}

- (void)handleOpenNotificationSettings:(NSString *)msgId {
    dispatch_async(dispatch_get_main_queue(), ^{
        NSURL *extURL = [NSURL URLWithString:@"x-apple.systempreferences:com.apple.Notifications-Settings.extension"];
        BOOL opened = extURL ? [[NSWorkspace sharedWorkspace] openURL:extURL] : NO;
        if (!opened) {
            NSURL *legacyURL = [NSURL URLWithString:@"x-apple.systempreferences:com.apple.preference.notifications"];
            if (legacyURL) { [[NSWorkspace sharedWorkspace] openURL:legacyURL]; }
        }
        [self replyToId:msgId result:@"ok" error:nil];
    });
}

- (void)handleCancelReminders:(NSString *)msgId {
    @try {
        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        [center getPendingNotificationRequestsWithCompletionHandler:^(NSArray<UNNotificationRequest *> *requests) {
            NSMutableArray<NSString *> *ids = [NSMutableArray array];
            for (UNNotificationRequest *r in requests) {
                if ([r.identifier hasPrefix:@"allegro_rem_"]) { [ids addObject:r.identifier]; }
            }
            if (ids.count > 0) {
                [center removePendingNotificationRequestsWithIdentifiers:ids];
            }
            self.lastScheduledCount = 0;
            self.lastNextAtMs = 0;
            self.lastScheduleResult = @"cancelled";
            if (msgId) { [self replyToId:msgId result:@"ok" error:nil]; }
        }];
    } @catch (NSException *ex) {
        if (msgId) { [self replyToId:msgId result:@"error" error:nil]; }
    }
}

- (void)scheduleReminderItems:(NSArray *)items center:(UNUserNotificationCenter *)center msgId:(NSString *)msgId {
    NSTimeInterval nowSec = [[NSDate date] timeIntervalSince1970];
    NSCalendar *cal = [NSCalendar currentCalendar];
    [center getPendingNotificationRequestsWithCompletionHandler:^(NSArray<UNNotificationRequest *> *requests) {
        NSInteger otherCount = 0;
        for (UNNotificationRequest *r in requests) {
            if (![r.identifier hasPrefix:@"allegro_rem_"]) { otherCount++; }
        }
        NSInteger cap = MAX(0, 64 - otherCount);
        NSMutableArray<UNNotificationRequest *> *newReqs = [NSMutableArray array];
        NSMutableSet<NSString *> *newIds = [NSMutableSet set];
        long long minAtMs = 0;

        for (id obj in items) {
            if ((NSInteger)newReqs.count >= cap) { break; }
            if (![obj isKindOfClass:[NSDictionary class]]) { continue; }
            NSDictionary *d = (NSDictionary *)obj;
            double atMs = [d[@"atMs"] doubleValue];
            double atSec = atMs / 1000.0;
            if (atSec <= nowSec + 5.0) { continue; }
            NSString *rid = [d[@"id"] isKindOfClass:[NSString class]] ? d[@"id"] : [[NSUUID UUID] UUIDString];
            NSString *sourceKey = [d[@"sourceKey"] isKindOfClass:[NSString class]] ? d[@"sourceKey"] : rid;
            NSString *title = [d[@"title"] isKindOfClass:[NSString class]] ? d[@"title"] : @"Allegro 提醒";
            NSString *text = [d[@"text"] isKindOfClass:[NSString class]] ? d[@"text"] : @"";
            NSString *channel = [d[@"channel"] isKindOfClass:[NSString class]] ? d[@"channel"] : @"class";
            NSString *target = [d[@"target"] isKindOfClass:[NSString class]] ? d[@"target"] : @"";
            NSDate *fireDate = [NSDate dateWithTimeIntervalSince1970:atSec];
            NSDateComponents *comps = [cal components:(NSCalendarUnitYear | NSCalendarUnitMonth | NSCalendarUnitDay | NSCalendarUnitHour | NSCalendarUnitMinute | NSCalendarUnitSecond)
                                             fromDate:fireDate];
            UNCalendarNotificationTrigger *trigger = [UNCalendarNotificationTrigger triggerWithDateMatchingComponents:comps repeats:NO];
            UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
            content.title = title.length ? title : @"Allegro 提醒";
            content.body = text ?: @"";
            if ([channel isEqualToString:@"quiet"]) {
                content.sound = nil;
                content.categoryIdentifier = @"allegro_reminder_quiet";
            } else if ([channel isEqualToString:@"class"]) {
                content.sound = [UNNotificationSound defaultSound];
                content.categoryIdentifier = @"allegro_reminder_class";
            } else {
                content.sound = [UNNotificationSound defaultSound];
                content.categoryIdentifier = @"allegro_reminder";
            }
            content.userInfo = @{
                @"id": rid ?: @"",
                @"sourceKey": sourceKey ?: @"",
                @"target": target ?: @"",
                @"channel": channel ?: @"class",
                @"title": content.title,
                @"body": content.body
            };
            if (@available(macOS 12.0, *)) {
                if ([channel isEqualToString:@"urgent"]) {
                    content.interruptionLevel = UNNotificationInterruptionLevelTimeSensitive;
                } else if ([channel isEqualToString:@"quiet"]) {
                    content.interruptionLevel = UNNotificationInterruptionLevelPassive;
                } else {
                    content.interruptionLevel = UNNotificationInterruptionLevelActive;
                }
            }
            NSString *reqId = [@"allegro_rem_" stringByAppendingString:rid];
            UNNotificationRequest *req = [UNNotificationRequest requestWithIdentifier:reqId content:content trigger:trigger];
            [newReqs addObject:req];
            [newIds addObject:reqId];
            long long msVal = (long long)atMs;
            if (minAtMs == 0 || msVal < minAtMs) { minAtMs = msVal; }
        }

        NSMutableArray<NSString *> *toRemove = [NSMutableArray array];
        for (UNNotificationRequest *r in requests) {
            if ([r.identifier hasPrefix:@"allegro_rem_"] && ![newIds containsObject:r.identifier]) {
                [toRemove addObject:r.identifier];
            }
        }
        if (toRemove.count > 0) {
            [center removePendingNotificationRequestsWithIdentifiers:toRemove];
        }
        if (newReqs.count == 0) {
            self.lastScheduledCount = 0;
            self.lastNextAtMs = 0;
            self.lastScheduleResult = @"ok";
            [self replyToId:msgId result:@"ok" error:nil];
            return;
        }
        dispatch_group_t grp = dispatch_group_create();
        __block NSInteger addedOk = 0;
        __block NSError *firstErr = nil;
        NSObject *lock = [[NSObject alloc] init];
        for (UNNotificationRequest *req in newReqs) {
            dispatch_group_enter(grp);
            [center addNotificationRequest:req withCompletionHandler:^(NSError * _Nullable error) {
                @synchronized (lock) {
                    if (error) {
                        if (!firstErr) { firstErr = error; }
                    } else {
                        addedOk++;
                    }
                }
                dispatch_group_leave(grp);
            }];
        }
        dispatch_group_notify(grp, dispatch_get_main_queue(), ^{
            self.lastScheduledCount = addedOk;
            self.lastNextAtMs = addedOk > 0 ? minAtMs : 0;
            if (firstErr) {
                NSString *resStr = [NSString stringWithFormat:@"error: %@", firstErr.localizedDescription ?: @"add failed"];
                self.lastScheduleResult = resStr;
                [self replyToId:msgId result:resStr error:nil];
            } else {
                self.lastScheduleResult = @"ok";
                [self replyToId:msgId result:@"ok" error:nil];
            }
        });
    }];
}

- (void)handleScheduleReminders:(NSString *)jsonStr msgId:(NSString *)msgId {
    NSData *data = [jsonStr dataUsingEncoding:NSUTF8StringEncoding];
    id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    if (![parsed isKindOfClass:[NSArray class]]) {
        self.lastScheduleResult = @"error: invalid json";
        [self replyToId:msgId result:@"error: invalid json" error:nil];
        return;
    }
    NSArray *items = (NSArray *)parsed;
    @try {
        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        if (items.count == 0) {
            [self scheduleReminderItems:items center:center msgId:msgId];
            return;
        }
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            UNAuthorizationStatus st = settings.authorizationStatus;
            BOOL ok = (st == UNAuthorizationStatusAuthorized || st == UNAuthorizationStatusProvisional);
            if (ok) {
                [self scheduleReminderItems:items center:center msgId:msgId];
                return;
            }
            if (st == UNAuthorizationStatusDenied) {
                self.lastScheduleResult = @"denied";
                [self replyToId:msgId result:@"denied" error:nil];
                return;
            }
            if (self.didAutoRequestNotifAuth) {
                self.lastScheduleResult = @"denied";
                [self replyToId:msgId result:@"denied" error:nil];
                return;
            }
            self.didAutoRequestNotifAuth = YES;
            [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge)
                                  completionHandler:^(BOOL granted, NSError *authErr) {
                if (granted && !authErr) {
                    [self scheduleReminderItems:items center:center msgId:msgId];
                    return;
                }
                if (!granted || (authErr && [authErr.domain isEqualToString:UNErrorDomain] && authErr.code == UNErrorCodeNotificationsNotAllowed)) {
                    self.lastScheduleResult = @"denied";
                    [self replyToId:msgId result:@"denied" error:nil];
                    return;
                }
                NSString *desc = [NSString stringWithFormat:@"error: %@", authErr.localizedDescription ?: @"auth failed"];
                self.lastScheduleResult = desc;
                [self replyToId:msgId result:desc error:nil];
            }];
        }];
    } @catch (NSException *ex) {
        NSString *desc = [NSString stringWithFormat:@"error: %@ (%@)", ex.name ?: @"exception", ex.reason ?: @""];
        self.lastScheduleResult = desc;
        [self replyToId:msgId result:desc error:nil];
    }
}

- (void)handleReminderDiagnostics:(NSString *)msgId {
    @try {
        UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
            [center getPendingNotificationRequestsWithCompletionHandler:^(NSArray<UNNotificationRequest *> *requests) {
                NSInteger cnt = 0;
                for (UNNotificationRequest *r in requests) {
                    if ([r.identifier hasPrefix:@"allegro_rem_"]) { cnt++; }
                }
                UNAuthorizationStatus st = settings.authorizationStatus;
                BOOL ok = (st == UNAuthorizationStatusAuthorized || st == UNAuthorizationStatusProvisional);
                NSString *authStr = @"notDetermined";
                if (st == UNAuthorizationStatusAuthorized) { authStr = @"authorized"; }
                else if (st == UNAuthorizationStatusProvisional) { authStr = @"provisional"; }
                else if (st == UNAuthorizationStatusDenied) { authStr = @"denied"; }
                NSInteger schedCnt = (self.lastScheduledCount > 0 ? self.lastScheduledCount : cnt);
                NSDictionary *res = @{
                    @"notifEnabled": @(ok),
                    @"permission": @(ok),
                    @"authStatus": authStr,
                    @"scheduledCount": @(schedCnt),
                    @"pendingCount": @(cnt),
                    @"nextAtMs": @(self.lastNextAtMs),
                    @"lastResult": (self.lastScheduleResult ?: @""),
                    @"platform": @"macos"
                };
                NSData *jd = [NSJSONSerialization dataWithJSONObject:res options:0 error:nil];
                NSString *js = jd ? [[NSString alloc] initWithData:jd encoding:NSUTF8StringEncoding] : @"{}";
                [self replyToId:msgId result:js error:nil];
            }];
        }];
    } @catch (NSException *ex) {
        [self replyToId:msgId result:@"{}" error:nil];
    }
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions options))completionHandler {
    if (@available(macOS 11.0, *)) {
        completionHandler(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionSound);
    } else {
        completionHandler(UNNotificationPresentationOptionAlert | UNNotificationPresentationOptionSound);
    }
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))completionHandler {
    NSString *actionId = response.actionIdentifier ?: @"";
    NSDictionary *info = response.notification.request.content.userInfo ?: @{};
    if ([actionId isEqualToString:@"allegro_busy"] || [actionId isEqualToString:@"allegro_done"]) {
        NSString *actName = [actionId isEqualToString:@"allegro_busy"] ? @"busy" : @"done";
        NSDictionary *payload = @{
            @"action": actName,
            @"id": [info[@"id"] isKindOfClass:[NSString class]] ? info[@"id"] : @"",
            @"sourceKey": [info[@"sourceKey"] isKindOfClass:[NSString class]] ? info[@"sourceKey"] : @"",
            @"kind": [info[@"channel"] isKindOfClass:[NSString class]] ? info[@"channel"] : @"daily",
            @"channel": [info[@"channel"] isKindOfClass:[NSString class]] ? info[@"channel"] : @"daily",
            @"title": [info[@"title"] isKindOfClass:[NSString class]] ? info[@"title"] : (response.notification.request.content.title ?: @"Allegro 提醒"),
            @"text": [info[@"body"] isKindOfClass:[NSString class]] ? info[@"body"] : (response.notification.request.content.body ?: @""),
            @"target": [info[@"target"] isKindOfClass:[NSString class]] ? info[@"target"] : @""
        };
        NSData *pd = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
        NSString *pJson = pd ? [[NSString alloc] initWithData:pd encoding:NSUTF8StringEncoding] : @"{}";
        dispatch_async(dispatch_get_main_queue(), ^{
            /* 静默后台处理，绝不把窗口拉到前台打断用户 */
            if (self.webViewLoaded && self.webView) {
                NSString *js = [NSString stringWithFormat:@"try{if(window.AR&&AR.Reminders&&AR.Reminders.onNotificationAction){AR.Reminders.onNotificationAction(%@);}}catch(e){}", pJson];
                [self evalWhenARReady:js attemptsLeft:6];
            } else {
                if (!self.pendingReminderActions) { self.pendingReminderActions = [NSMutableArray array]; }
                [self.pendingReminderActions addObject:pJson];
                if ([actName isEqualToString:@"busy"]) {
                    UNMutableNotificationContent *fc = [[UNMutableNotificationContent alloc] init];
                    fc.title = payload[@"title"];
                    fc.body = payload[@"text"];
                    fc.sound = [UNNotificationSound defaultSound];
                    fc.categoryIdentifier = @"allegro_reminder";
                    fc.userInfo = info;
                    UNTimeIntervalNotificationTrigger *trig = [UNTimeIntervalNotificationTrigger triggerWithTimeInterval:1800 repeats:NO];
                    NSString *sid = [@"allegro_busy_fb_" stringByAppendingString:[[NSUUID UUID] UUIDString]];
                    [center addNotificationRequest:[UNNotificationRequest requestWithIdentifier:sid content:fc trigger:trig] withCompletionHandler:nil];
                }
            }
        });
        completionHandler();
        return;
    }
    NSString *target = [info[@"target"] isKindOfClass:[NSString class]] ? info[@"target"] : @"";
    dispatch_async(dispatch_get_main_queue(), ^{
        if (self.window) {
            [self.window makeKeyAndOrderFront:nil];
            [NSApp activateIgnoringOtherApps:YES];
        }
        if (target.length > 0) {
            self.pendingReminderTarget = target;
            if (self.webViewLoaded) {
                [self flushPendingDeepLinks];
            }
        }
    });
    completionHandler();
}

/* ── WidgetKit Shared Payload Sync ─────────────────────────────────── */

- (NSString *)widgetPayloadPath {
    NSArray<NSString *> *dirs = NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory, NSUserDomainMask, YES);
    NSString *base = dirs.firstObject ?: [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Application Support"];
    NSString *dir = [base stringByAppendingPathComponent:@"Allegro"];
    [[NSFileManager defaultManager] createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
    return [dir stringByAppendingPathComponent:@"widget-payload.json"];
}

- (void)handleSyncWidget:(NSString *)jsonStr msgId:(NSString *)msgId {
    if (jsonStr.length == 0) {
        [self replyToId:msgId result:@"{\"ok\":false,\"count\":0,\"error\":\"empty payload\"}" error:nil];
        return;
    }
    static dispatch_queue_t sWidgetSyncQueue = nil;
    static dispatch_block_t sReloadWorkItem = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        sWidgetSyncQueue = dispatch_queue_create("com.etoilezzz.allegro.widgetsync", DISPATCH_QUEUE_SERIAL);
    });
    NSString *payloadCopy = [jsonStr copy];
    NSString *path = [self widgetPayloadPath];
    NSString *containerDir = [NSHomeDirectory() stringByAppendingPathComponent:@"Library/Containers/com.etoilezzz.allegro.widgets/Data/Library/Application Support/Allegro"];
    // 先立即应答 JS，文件写盘与 WidgetKit 刷新移入后台低优先级队列，避免阻塞 WebView 动画帧率
    [self replyToId:msgId result:@"{\"ok\":true,\"count\":1,\"error\":\"\"}" error:nil];
    dispatch_async(sWidgetSyncQueue, ^{
        NSError *err = nil;
        BOOL ok = [payloadCopy writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:&err];
        if ([[NSFileManager defaultManager] fileExistsAtPath:containerDir]) {
            NSString *cPath = [containerDir stringByAppendingPathComponent:@"widget-payload.json"];
            [payloadCopy writeToFile:cPath atomically:YES encoding:NSUTF8StringEncoding error:nil];
        }
        if (ok) {
            if (sReloadWorkItem) { dispatch_block_cancel(sReloadWorkItem); }
            dispatch_block_t item = dispatch_block_create(0, ^{
                @try { allegro_reload_widgets(); } @catch (NSException *ex) { }
            });
            sReloadWorkItem = item;
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(350 * NSEC_PER_MSEC)), sWidgetSyncQueue, item);
        }
    });
}

- (void)handleWidgetDiagnostics:(NSString *)msgId {
    NSString *path = [self widgetPayloadPath];
    NSFileManager *fm = [NSFileManager defaultManager];
    BOOL exists = [fm fileExistsAtPath:path];
    long long updatedMs = 0;
    NSString *dateText = @"";
    NSInteger todayCount = 0;
    if (exists) {
        NSDictionary *attrs = [fm attributesOfItemAtPath:path error:nil];
        NSDate *mod = attrs[NSFileModificationDate];
        if (mod) { updatedMs = (long long)([mod timeIntervalSince1970] * 1000.0); }
        NSData *raw = [NSData dataWithContentsOfFile:path];
        id obj = raw ? [NSJSONSerialization JSONObjectWithData:raw options:0 error:nil] : nil;
        if ([obj isKindOfClass:[NSDictionary class]]) {
            NSDictionary *d = (NSDictionary *)obj;
            if ([d[@"dateText"] isKindOfClass:[NSString class]]) { dateText = d[@"dateText"]; }
            if ([d[@"today"] isKindOfClass:[NSArray class]]) { todayCount = [(NSArray *)d[@"today"] count]; }
        }
    }
    NSDictionary *res = @{
        @"platform": @"macos",
        @"hasPayload": @(exists),
        @"updatedAt": @(updatedMs),
        @"dateText": dateText,
        @"todayCount": @(todayCount),
        @"total": @(3)
    };
    NSData *jd = [NSJSONSerialization dataWithJSONObject:res options:0 error:nil];
    NSString *js = jd ? [[NSString alloc] initWithData:jd encoding:NSUTF8StringEncoding] : @"{}";
    [self replyToId:msgId result:js error:nil];
}

@end
