// Compiled on the Assistant's Mac on first use (RemindersHelper.ts). Changing either string
// rebuilds the app, and macOS then asks for Reminders access again.
export const REMINDERS_HELPER_SOURCE = String.raw`import AppKit
import EventKit
import Foundation

// Usage: AgentDockReminders <status|request-access|sync> <request.json> <response.json>
// The AgentDock server launches this app through LaunchServices so macOS asks for, and
// remembers, Reminders access for this app rather than for AgentDock itself.

final class Responder: @unchecked Sendable {
  private let lock = NSLock()
  private let path: String

  init(path: String) {
    self.path = path
  }

  func send(_ body: [String: Any]) -> Never {
    lock.lock()
    if let data = try? JSONSerialization.data(withJSONObject: body, options: []) {
      try? data.write(to: URL(fileURLWithPath: path), options: .atomic)
    }
    exit(0)
  }
}

final class Box<Value>: @unchecked Sendable {
  var value: Value
  init(_ value: Value) {
    self.value = value
  }
}

struct HelperFailure: LocalizedError {
  let message: String
  var errorDescription: String? { message }
}

let arguments = CommandLine.arguments
if arguments.count < 4 {
  FileHandle.standardError.write("usage: AgentDockReminders <command> <request> <response>\n".data(using: .utf8)!)
  exit(64)
}
let command = arguments[1]
let responder = Responder(path: arguments[3])
let request =
  (try? JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: arguments[2]))))
  as? [String: Any] ?? [:]
let timeoutSeconds = (request["timeoutSeconds"] as? NSNumber)?.doubleValue ?? 60
let listName = (request["listName"] as? String) ?? "AgentDock"
let markerPrefix = "AgentDock task "
// Local time with its offset, so due times read the way the user set them.
let isoFormatter: ISO8601DateFormatter = {
  let formatter = ISO8601DateFormatter()
  formatter.timeZone = TimeZone.current
  return formatter
}()

func authorization() -> String {
  switch EKEventStore.authorizationStatus(for: .reminder) {
  case .notDetermined: return "notDetermined"
  case .restricted: return "restricted"
  case .denied: return "denied"
  case .fullAccess: return "fullAccess"
  case .writeOnly: return "writeOnly"
  @unknown default: return "unknown"
  }
}

func fetch(_ store: EKEventStore, _ predicate: NSPredicate) -> [EKReminder] {
  let semaphore = DispatchSemaphore(value: 0)
  let found = Box<[EKReminder]>([])
  _ = store.fetchReminders(matching: predicate) { reminders in
    found.value = reminders ?? []
    semaphore.signal()
  }
  semaphore.wait()
  return found.value
}

func dueString(_ components: DateComponents?) -> String? {
  guard let components = components, let year = components.year, let month = components.month,
    let day = components.day
  else { return nil }
  if components.hour != nil, let date = Calendar.current.date(from: components) {
    return isoFormatter.string(from: date)
  }
  return String(format: "%04d-%02d-%02d", year, month, day)
}

func dueComponents(_ value: Any?) -> DateComponents? {
  guard let due = value as? [String: Any] else { return nil }
  if let date = due["date"] as? String {
    let parts = date.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    return DateComponents(year: parts[0], month: parts[1], day: parts[2])
  }
  if let milliseconds = (due["atMs"] as? NSNumber)?.doubleValue {
    let date = Date(timeIntervalSince1970: milliseconds / 1000)
    var components = Calendar.current.dateComponents(
      [.year, .month, .day, .hour, .minute], from: date)
    components.timeZone = TimeZone.current
    return components
  }
  return nil
}

func describe(_ reminder: EKReminder) -> [String: Any] {
  var item: [String: Any] = [
    "reminderId": reminder.calendarItemIdentifier,
    "title": reminder.title ?? "",
    "notes": reminder.notes ?? "",
    "completed": reminder.isCompleted,
  ]
  if let date = reminder.completionDate { item["completionDate"] = isoFormatter.string(from: date) }
  if let due = dueString(reminder.dueDateComponents) { item["due"] = due }
  return item
}

final class AgentDockList {
  let store: EKEventStore
  var calendar: EKCalendar?
  private var markers: [String: EKReminder]?

  init(store: EKEventStore) {
    self.store = store
    let lists = store.calendars(for: .reminder).filter { $0.title == listName }
    let source = store.defaultCalendarForNewReminders()?.source
    calendar = lists.first(where: { $0.source == source }) ?? lists.first
  }

  func ensureCalendar() throws -> EKCalendar {
    if let calendar = calendar { return calendar }
    guard
      let source = store.defaultCalendarForNewReminders()?.source
        ?? store.sources.first(where: { $0.sourceType == .local })
    else { throw HelperFailure(message: "no Reminders account to add the list to") }
    let created = EKCalendar(for: .reminder, eventStore: store)
    created.title = listName
    created.source = source
    try store.saveCalendar(created, commit: true)
    calendar = created
    markers = nil
    return created
  }

  // Item identifiers can change after a full sync, so each reminder also carries its task's marker line.
  func byMarker(_ taskId: String) -> EKReminder? {
    if markers == nil {
      var found: [String: EKReminder] = [:]
      if let calendar = calendar {
        for reminder in fetch(store, store.predicateForReminders(in: [calendar])) {
          for line in (reminder.notes ?? "").split(whereSeparator: \.isNewline) {
            let text = line.trimmingCharacters(in: .whitespaces)
            if text.hasPrefix(markerPrefix) {
              found[String(text.dropFirst(markerPrefix.count))] = reminder
            }
          }
        }
      }
      markers = found
    }
    return markers?[taskId]
  }

  func find(taskId: String, reminderId: String?) -> EKReminder? {
    if let reminderId = reminderId,
      let reminder = store.calendarItem(withIdentifier: reminderId) as? EKReminder
    {
      return reminder
    }
    return byMarker(taskId)
  }
}

func dueSoon(_ store: EKEventStore, days: Int, excluding list: EKCalendar?) -> [[String: Any]] {
  let calendars = store.calendars(for: .reminder).filter {
    $0.title != listName && $0.calendarIdentifier != list?.calendarIdentifier
  }
  if calendars.isEmpty { return [] }
  let end = Calendar.current.date(byAdding: .day, value: days, to: Date()) ?? Date()
  let predicate = store.predicateForIncompleteReminders(
    withDueDateStarting: nil, ending: end, calendars: calendars)
  let dated = fetch(store, predicate).compactMap { reminder -> (Date, EKReminder)? in
    guard let components = reminder.dueDateComponents,
      let date = Calendar.current.date(from: components)
    else { return nil }
    return (date, reminder)
  }
  return dated.sorted { $0.0 < $1.0 }.prefix(100).map { entry in
    let reminder = entry.1
    var item: [String: Any] = [
      "title": reminder.title ?? "",
      "list": reminder.calendar?.title ?? "",
    ]
    if let due = dueString(reminder.dueDateComponents) { item["due"] = due }
    let notes = (reminder.notes ?? "")
      .components(separatedBy: .newlines)
      .joined(separator: " ")
      .trimmingCharacters(in: .whitespaces)
    if !notes.isEmpty { item["notes"] = String(notes.prefix(280)) }
    return item
  }
}

func sync() {
  let access = authorization()
  if access != "fullAccess" {
    responder.send(["ok": true, "authorization": access])
  }
  let store = EKEventStore()
  let list = AgentDockList(store: store)
  let reads = request["reads"] as? [[String: Any]] ?? []
  let upserts = request["upserts"] as? [[String: Any]] ?? []
  let deletes = request["deletes"] as? [String] ?? []
  let dueDays = (request["dueWithinDays"] as? NSNumber)?.intValue ?? 0

  var items: [[String: Any]] = []
  for read in reads {
    guard let taskId = read["taskId"] as? String else { continue }
    if let reminder = list.find(taskId: taskId, reminderId: read["reminderId"] as? String) {
      var item = describe(reminder)
      item["taskId"] = taskId
      item["exists"] = true
      items.append(item)
    } else {
      items.append(["taskId": taskId, "exists": false])
    }
  }

  var saved: [(String, EKReminder)] = []
  var written: [[String: Any]] = []
  for upsert in upserts {
    guard let taskId = upsert["taskId"] as? String else { continue }
    let reminderId = upsert["reminderId"] as? String
    do {
      var reminder = list.find(taskId: taskId, reminderId: reminderId)
      if reminder == nil && reminderId != nil {
        written.append(["taskId": taskId, "missing": true])
        continue
      }
      if reminder == nil {
        let created = EKReminder(eventStore: store)
        created.calendar = try list.ensureCalendar()
        reminder = created
      }
      guard let target = reminder else { continue }
      target.title = (upsert["title"] as? String) ?? ""
      target.notes = upsert["notes"] as? String
      target.dueDateComponents = dueComponents(upsert["due"])
      let completed = (upsert["completed"] as? Bool) ?? false
      if target.isCompleted != completed { target.isCompleted = completed }
      try store.save(target, commit: false)
      saved.append((taskId, target))
    } catch {
      written.append(["taskId": taskId, "error": error.localizedDescription])
    }
  }

  var deleted: [String] = []
  for reminderId in deletes {
    guard let reminder = store.calendarItem(withIdentifier: reminderId) as? EKReminder else {
      deleted.append(reminderId)
      continue
    }
    do {
      try store.remove(reminder, commit: false)
      deleted.append(reminderId)
    } catch {
      continue
    }
  }

  if !saved.isEmpty || !deleted.isEmpty {
    do {
      try store.commit()
    } catch {
      responder.send([
        "ok": false, "authorization": access, "error": "commit: " + error.localizedDescription,
      ])
    }
  }
  for (taskId, reminder) in saved {
    written.append(["taskId": taskId, "reminderId": reminder.calendarItemIdentifier])
  }

  var response: [String: Any] = [
    "ok": true, "authorization": access, "items": items, "written": written, "deleted": deleted,
  ]
  if dueDays > 0 {
    response["due"] = dueSoon(store, days: dueDays, excluding: list.calendar)
  }
  responder.send(response)
}

func requestAccess() {
  let store = EKEventStore()
  let finish: (Bool, Error?) -> Void = { granted, _ in
    responder.send(["ok": true, "granted": granted, "authorization": authorization()])
  }
  if #available(macOS 14.0, *) {
    store.requestFullAccessToReminders(completion: finish)
  } else {
    store.requestAccess(to: .reminder, completion: finish)
  }
}

DispatchQueue.global().asyncAfter(deadline: .now() + timeoutSeconds) {
  responder.send(["ok": false, "authorization": authorization(), "error": "timeout"])
}

let application = NSApplication.shared
application.setActivationPolicy(.accessory)
DispatchQueue.global(qos: .userInitiated).async {
  switch command {
  case "status":
    responder.send(["ok": true, "authorization": authorization()])
  case "request-access":
    requestAccess()
  case "sync":
    sync()
  default:
    responder.send(["ok": false, "error": "unknown command " + command])
  }
}
application.run()
`;

export const REMINDERS_HELPER_INFO_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key>
  <string>com.agentdock.reminders</string>
  <key>CFBundleName</key>
  <string>AgentDock Reminders</string>
  <key>CFBundleDisplayName</key>
  <string>AgentDock Reminders</string>
  <key>CFBundleExecutable</key>
  <string>AgentDockReminders</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSRemindersUsageDescription</key>
  <string>AgentDock keeps your Assistant's tasks in a Reminders list named AgentDock.</string>
  <key>NSRemindersFullAccessUsageDescription</key>
  <string>AgentDock keeps your Assistant's tasks in a Reminders list named AgentDock, and the Assistant reads your reminders that are due soon.</string>
</dict>
</plist>
`;
