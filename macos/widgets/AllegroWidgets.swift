import WidgetKit
import SwiftUI
import Foundation
import Darwin

// MARK: - Data Models (matches AR.WidgetData JSON)

struct TodayRowItem: Decodable, Identifiable {
    let id = UUID()
    let time: String
    let name: String
    let place: String
    let color: String

    enum CodingKeys: String, CodingKey { case time, name, place, color }
}

struct FocusEventItem: Decodable, Identifiable {
    let id: String
    let title: String
    let time: String
    let tag: String
    let color: String
    let urgent: Bool
}

struct FocusHwItem: Decodable, Identifiable {
    let id = UUID()
    let text: String
    let meta: String
    let dueLabel: String?
    let urgent: Bool

    enum CodingKeys: String, CodingKey { case text, meta, dueLabel, urgent }
}

struct FocusTaskItem: Decodable, Identifiable {
    let id = UUID()
    let text: String
    let done: Double
    let target: Double
    let unit: String
    let pct: Int
    let pending: Bool

    enum CodingKeys: String, CodingKey { case text, done, target, unit, pct, pending }
}

struct FocusConfigModel: Decodable {
    let density: String?
    let showStats: Bool?
}

struct FocusBlock: Decodable {
    let todayCount: Int?
    let hwCount: Int?
    let taskDoneCount: Int?
    let taskTotalCount: Int?
    let summary: String?
    let activeOrder: [String]?
    let config: FocusConfigModel?
    let events: [FocusEventItem]?
    let homework: [FocusHwItem]?
    let tasks: [FocusTaskItem]?
}

struct WidgetPayload: Decodable {
    let dateText: String?
    let weekNo: Int?
    let weekRange: String?
    let todayTitle: String?
    let todaySub: String?
    let todayBadge: String?
    let nextLabel: String?
    let nextIn: String?
    let nextName: String?
    let nextTime: String?
    let nextPlace: String?
    let nextStartMs: Double?
    let nextEndMs: Double?
    let accent: String?
    let today: [TodayRowItem]?
    let focus: FocusBlock?
}

// MARK: - Store & Timeline Provider

enum PayloadLoader {
    static func candidateURLs() -> [URL] {
        var urls: [URL] = []
        if let appSup = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first {
            urls.append(appSup.appendingPathComponent("Allegro/widget-payload.json"))
        }
        if let pw = getpwuid(getuid()), let dirCStr = pw.pointee.pw_dir {
            let realHome = String(cString: dirCStr)
            let realURL = URL(fileURLWithPath: realHome)
                .appendingPathComponent("Library/Application Support/Allegro/widget-payload.json")
            urls.append(realURL)
        }
        return urls
    }

    static func load() -> WidgetPayload? {
        for u in candidateURLs() {
            if let data = try? Data(contentsOf: u),
               let obj = try? JSONDecoder().decode(WidgetPayload.self, from: data) {
                return obj
            }
        }
        return nil
    }
}

struct AllegroEntry: TimelineEntry {
    let date: Date
    let payload: WidgetPayload?
}

struct AllegroProvider: TimelineProvider {
    func placeholder(in context: Context) -> AllegroEntry {
        AllegroEntry(date: Date(), payload: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (AllegroEntry) -> Void) {
        completion(AllegroEntry(date: Date(), payload: PayloadLoader.load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<AllegroEntry>) -> Void) {
        let now = Date()
        let entry = AllegroEntry(date: now, payload: PayloadLoader.load())
        let nextRefresh = Calendar.current.date(byAdding: .minute, value: 15, to: now) ?? now.addingTimeInterval(900)
        completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
    }
}

// MARK: - Helpers

extension Color {
    init(hex: String?, fallback: Color = Color(red: 0.486, green: 0.431, blue: 0.902)) {
        guard var raw = hex?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            self = fallback
            return
        }
        if raw.hasPrefix("#") { raw.removeFirst() }
        guard raw.count == 6, let val = UInt64(raw, radix: 16) else {
            self = fallback
            return
        }
        let r = Double((val >> 16) & 0xFF) / 255.0
        let g = Double((val >> 8) & 0xFF) / 255.0
        let b = Double(val & 0xFF) / 255.0
        self = Color(red: r, green: g, blue: b)
    }
}

func formatNum(_ v: Double) -> String {
    if abs(v.rounded() - v) < 0.01 { return String(Int(v.rounded())) }
    return String(format: "%.1f", v)
}

@ViewBuilder
func widgetBgSurface() -> some View {
    if #available(macOS 14.0, *) {
        Color.clear.containerBackground(.ultraThinMaterial, for: .widget)
    } else {
        Color.clear
    }
}

// MARK: - ① Next Class Widget (Small)

struct NextClassView: View {
    let entry: AllegroEntry

    var body: some View {
        let p = entry.payload
        let accent = Color(hex: p?.accent)
        let hasClass = !(p?.nextName ?? "").isEmpty
        let startMs = p?.nextStartMs ?? 0
        let endMs = p?.nextEndMs ?? 0
        let nowMs = entry.date.timeIntervalSince1970 * 1000.0
        let isOngoing = startMs > 0 && nowMs >= startMs && endMs > startMs && nowMs < endMs

        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(isOngoing ? "正在上课" : (p?.nextLabel ?? "下一节课"))
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(.secondary)
                    .lineLimit(1)
                Spacer(minLength: 4)
                if hasClass && startMs > 0 && nowMs < startMs {
                    Text(Date(timeIntervalSince1970: startMs / 1000.0), style: .relative)
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundColor(accent)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(accent.opacity(0.16))
                        .clipShape(Capsule())
                        .lineLimit(1)
                } else if let inTxt = p?.nextIn, !inTxt.isEmpty {
                    Text(inTxt)
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundColor(accent)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 2)
                        .background(accent.opacity(0.16))
                        .clipShape(Capsule())
                        .lineLimit(1)
                }
            }

            Spacer(minLength: 2)

            VStack(alignment: .leading, spacing: 4) {
                Text(hasClass ? (p?.nextName ?? "") : "最近没有安排")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundColor(.primary)
                    .lineLimit(2)

                if let place = p?.nextPlace, !place.isEmpty {
                    Text(place)
                        .font(.system(size: 14, weight: .bold))
                        .foregroundColor(accent)
                        .lineLimit(2)
                }
            }

            Spacer(minLength: 2)

            Text(hasClass ? (p?.nextTime ?? "") : "打开 Allegro 导入课表")
                .font(.system(size: 11, weight: .medium))
                .foregroundColor(.secondary)
                .lineLimit(1)
        }
        .padding(14)
        .widgetURL(URL(string: "allegro://today"))
    }
}

struct NextClassWidget: Widget {
    let kind: String = "com.etoilezzz.allegro.next"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: AllegroProvider()) { entry in
            if #available(macOS 14.0, *) {
                NextClassView(entry: entry)
                    .containerBackground(.ultraThinMaterial, for: .widget)
            } else {
                NextClassView(entry: entry)
            }
        }
        .configurationDisplayName("最近的课")
        .description("显示下一节或正在上的课程、放大教室位置与实时倒计时。")
        .supportedFamilies([.systemSmall])
    }
}

// MARK: - ② Today Schedule Widget (Medium)

struct TodayScheduleView: View {
    let entry: AllegroEntry

    var body: some View {
        let p = entry.payload
        let accent = Color(hex: p?.accent)
        let rows = Array((p?.today ?? []).prefix(4))

        VStack(alignment: .leading, spacing: 7) {
            HStack {
                Text(p?.dateText ?? "今天")
                    .font(.system(size: 13, weight: .bold))
                    .foregroundColor(.primary)
                    .lineLimit(1)
                Spacer()
                Text(rows.isEmpty ? "无课" : "\((p?.today ?? []).count) 节课")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(accent)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 2)
                    .background(accent.opacity(0.16))
                    .clipShape(Capsule())
            }

            if rows.isEmpty {
                Spacer()
                HStack {
                    Spacer()
                    VStack(spacing: 4) {
                        Text("今天没有课")
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundColor(.primary)
                        Text("可以在「聚焦」中查看待办与考试")
                            .font(.system(size: 11))
                            .foregroundColor(.secondary)
                    }
                    Spacer()
                }
                Spacer()
            } else {
                VStack(alignment: .leading, spacing: 5) {
                    ForEach(rows) { r in
                        HStack(spacing: 8) {
                            RoundedRectangle(cornerRadius: 2)
                                .fill(Color(hex: r.color, fallback: accent))
                                .frame(width: 3, height: 22)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(r.name)
                                    .font(.system(size: 12.5, weight: .semibold))
                                    .foregroundColor(.primary)
                                    .lineLimit(1)
                                Text(r.place.isEmpty ? r.time : "\(r.time) · \(r.place)")
                                    .font(.system(size: 10.5))
                                    .foregroundColor(.secondary)
                                    .lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                    }
                }
                Spacer(minLength: 0)
            }
        }
        .padding(14)
        .widgetURL(URL(string: "allegro://today"))
    }
}

struct TodayScheduleWidget: Widget {
    let kind: String = "com.etoilezzz.allegro.today"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: AllegroProvider()) { entry in
            if #available(macOS 14.0, *) {
                TodayScheduleView(entry: entry)
                    .containerBackground(.ultraThinMaterial, for: .widget)
            } else {
                TodayScheduleView(entry: entry)
            }
        }
        .configurationDisplayName("今日日程")
        .description("紧凑查看今天要上的课程、时间与教室。")
        .supportedFamilies([.systemMedium])
    }
}

// MARK: - ③ Focus Widget (Small / Medium / Large)

struct FocusModuleBox: View {
    let modKey: String
    let payload: WidgetPayload?
    let dense: Bool
    let accent: Color

    var body: some View {
        let fc = payload?.focus
        let pad: CGFloat = dense ? 7 : 9

        VStack(alignment: .leading, spacing: dense ? 4 : 6) {
            if modKey == "next" {
                HStack {
                    Text(payload?.nextLabel ?? "下节课")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundColor(.secondary)
                    Spacer()
                    Text(payload?.nextIn ?? "")
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundColor(accent)
                }
                Text((payload?.nextName ?? "").isEmpty ? "最近没有课" : (payload?.nextName ?? ""))
                    .font(.system(size: 13, weight: .bold))
                    .foregroundColor(.primary)
                    .lineLimit(1)
                if let pl = payload?.nextPlace, !pl.isEmpty {
                    Text("\(pl) · \(payload?.nextTime ?? "")")
                        .font(.system(size: 10.5))
                        .foregroundColor(.secondary)
                        .lineLimit(1)
                } else {
                    Text(payload?.nextTime ?? "")
                        .font(.system(size: 10.5))
                        .foregroundColor(.secondary)
                        .lineLimit(1)
                }
            } else if modKey == "events" {
                let evs = Array((fc?.events ?? []).prefix(dense ? 3 : 2))
                HStack {
                    Text("日程与考试")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundColor(.secondary)
                    Spacer()
                    Text("\((fc?.events ?? []).count) 项")
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundColor(accent)
                }
                ForEach(evs) { ev in
                    HStack(spacing: 5) {
                        Circle()
                            .fill(Color(hex: ev.color, fallback: accent))
                            .frame(width: 6, height: 6)
                        Text(ev.title)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundColor(.primary)
                            .lineLimit(1)
                        Spacer(minLength: 2)
                        Text(ev.time)
                            .font(.system(size: 10))
                            .foregroundColor(ev.urgent ? .red : .secondary)
                            .lineLimit(1)
                    }
                }
            } else if modKey == "homework" {
                let hws = Array((fc?.homework ?? []).prefix(dense ? 3 : 2))
                HStack {
                    Text("待交作业")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundColor(.secondary)
                    Spacer()
                    Text("\(fc?.hwCount ?? hws.count) 项")
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundColor(accent)
                }
                ForEach(hws) { hw in
                    HStack(spacing: 5) {
                        Circle()
                            .fill(hw.urgent ? Color.red : accent)
                            .frame(width: 6, height: 6)
                        Text(hw.text)
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundColor(hw.urgent ? .red : .primary)
                            .lineLimit(1)
                        Spacer(minLength: 2)
                        Text(hw.dueLabel ?? hw.meta)
                            .font(.system(size: 10))
                            .foregroundColor(.secondary)
                            .lineLimit(1)
                    }
                }
            } else {
                let tks = Array((fc?.tasks ?? []).prefix(dense ? 3 : 2))
                HStack {
                    Text("任务打卡")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundColor(.secondary)
                    Spacer()
                    Text("\(fc?.taskDoneCount ?? 0)/\(fc?.taskTotalCount ?? 0)")
                        .font(.system(size: 10.5, weight: .bold))
                        .foregroundColor(accent)
                }
                ForEach(tks) { tk in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(tk.text)
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundColor(.primary)
                                .lineLimit(1)
                            Spacer(minLength: 4)
                            Text("\(formatNum(tk.done))/\(formatNum(tk.target))\(tk.unit)")
                                .font(.system(size: 10))
                                .foregroundColor(.secondary)
                        }
                        GeometryReader { geo in
                            ZStack(alignment: .leading) {
                                Capsule().fill(Color.primary.opacity(0.10))
                                Capsule()
                                    .fill(accent)
                                    .frame(width: max(2, geo.size.width * CGFloat(min(100, max(0, tk.pct))) / 100.0))
                            }
                        }
                        .frame(height: 4)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(pad)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color.primary.opacity(0.055))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

struct FocusWidgetView: View {
    @Environment(\.widgetFamily) var family
    let entry: AllegroEntry

    var body: some View {
        let p = entry.payload
        let fc = p?.focus
        let accent = Color(hex: p?.accent)
        let dense = (fc?.config?.density == "dense")
        let showStats = fc?.config?.showStats ?? true
        let order = fc?.activeOrder ?? []

        VStack(alignment: .leading, spacing: dense ? 6 : 8) {
            HStack {
                Text(family == .systemSmall ? "聚焦" : "聚焦 · \(p?.dateText ?? "今天")")
                    .font(.system(size: 12.5, weight: .bold))
                    .foregroundColor(.primary)
                    .lineLimit(1)
                Spacer()
                Text(fc?.summary ?? "打开同步")
                    .font(.system(size: 10.5, weight: .semibold))
                    .foregroundColor(accent)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(accent.opacity(0.16))
                    .clipShape(Capsule())
                    .lineLimit(1)
            }

            if order.isEmpty {
                Spacer()
                Text("当前筛选范围暂无待办")
                    .font(.system(size: 12))
                    .foregroundColor(.secondary)
                    .frame(maxWidth: .infinity)
                Spacer()
            } else if family == .systemSmall {
                FocusModuleBox(modKey: order[0], payload: p, dense: true, accent: accent)
            } else if family == .systemMedium {
                HStack(spacing: 8) {
                    FocusModuleBox(modKey: order[0], payload: p, dense: dense, accent: accent)
                    if order.count >= 2 {
                        FocusModuleBox(modKey: order[1], payload: p, dense: dense, accent: accent)
                    }
                }
            } else {
                if showStats {
                    HStack(spacing: 7) {
                        statTile(value: "\(fc?.todayCount ?? (p?.today ?? []).count) 节", label: "今日课程")
                        statTile(value: "\(fc?.hwCount ?? 0) 项", label: "待交作业")
                        statTile(value: "\(fc?.taskDoneCount ?? 0)/\(fc?.taskTotalCount ?? 0)", label: "今日任务")
                    }
                }
                FocusModuleBox(modKey: order[0], payload: p, dense: dense, accent: accent)
                if order.count >= 2 {
                    HStack(spacing: 8) {
                        FocusModuleBox(modKey: order[1], payload: p, dense: dense, accent: accent)
                        if order.count >= 3 {
                            FocusModuleBox(modKey: order[2], payload: p, dense: dense, accent: accent)
                        }
                    }
                }
            }
        }
        .padding(dense ? 11 : 14)
        .widgetURL(URL(string: "allegro://today"))
    }

    private func statTile(value: String, label: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(value)
                .font(.system(size: 13.5, weight: .bold))
                .foregroundColor(.primary)
                .lineLimit(1)
            Text(label)
                .font(.system(size: 10))
                .foregroundColor(.secondary)
                .lineLimit(1)
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.primary.opacity(0.055))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }
}

struct FocusWidget: Widget {
    let kind: String = "com.etoilezzz.allegro.focus"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: AllegroProvider()) { entry in
            if #available(macOS 14.0, *) {
                FocusWidgetView(entry: entry)
                    .containerBackground(.ultraThinMaterial, for: .widget)
            } else {
                FocusWidgetView(entry: entry)
            }
        }
        .configurationDisplayName("聚焦")
        .description("按你的优先级集中查看下节课、考试日程、待交作业与任务打卡。")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

// MARK: - Bundle Entry

@main
struct AllegroWidgetsBundle: WidgetBundle {
    var body: some Widget {
        FocusWidget()
        NextClassWidget()
        TodayScheduleWidget()
    }
}
