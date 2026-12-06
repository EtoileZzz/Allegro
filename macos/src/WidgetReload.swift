import Foundation
import WidgetKit

@_cdecl("allegro_reload_widgets")
public func allegroReloadWidgets() {
    if #available(macOS 11.0, *) {
        WidgetCenter.shared.reloadAllTimelines()
    }
}
