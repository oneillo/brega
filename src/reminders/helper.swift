// Brega's Reminders helper: the one program that talks to Apple Reminders
// (src/reminders/types.ts has the contract, and why it is a program of its
// own). Packaging builds it with Apple's Swift compiler into a small app
// inside Brega.app, and the bridge (src/reminders/bridge.ts) starts it
// through `open`, so macOS sees this app asking for access, not whatever
// started the bridge.
//
// It reads one request (a line of JSON) on its standard input, writes one
// answer (a line of JSON) on its standard output, and ends. It never waits
// long: it ends on its own after a short time, so a stuck one never lingers.
//
// What it keeps to:
// - It reads Brega's access without asking. It asks macOS only for
//   "ask_for_access", which comes only from your click in Settings.
// - It touches nothing in Reminders unless access is allowed.
// - The fence: for a reminder, it checks the list against the lists file in
//   Brega's own fixed data folder, worked out from its own app ID, and
//   refuses any list that file doesn't name, whoever asks. No request names
//   a file: a program that starts it itself can't hand it one of its own.
//   It changes or deletes a reminder only when it is in that list.
// - It reads open reminders only, at most the request's limit.
// - A day alone is a reminder for that day, with no alert, and no time zone
//   (Apple's "floating" date: the same day wherever it is seen). A day and a
//   time is a reminder at that time in the Mac's own time zone, with an
//   alert then. Days are always read and written in the Gregorian calendar,
//   which EventKit requires, whatever calendar the Mac shows.
// - It writes one answer, ever: the first to come wins, from any thread.

import EventKit
import Foundation

/// The most it ever reads from a list, whatever the request says (READ_LIMIT in types.ts).
let readCap = 200
/// How long it may take before it gives up and ends: long enough for you to answer macOS's question.
let askSeconds = 150.0
let otherSeconds = 20.0

// MARK: Answers

/// Taken by the first answer and never given back: any other answer (the time
/// limit meeting a late reply from Reminders, say) waits here until it ends.
let oneAnswer = NSLock()

func send(_ answer: [String: Any]) -> Never {
  oneAnswer.lock()
  var data = (try? JSONSerialization.data(withJSONObject: answer)) ?? Data("{\"ok\":false,\"code\":\"failed\",\"message\":\"The helper couldn't write its answer.\"}".utf8)
  data.append(0x0A)
  FileHandle.standardOutput.write(data)
  exit(0)
}

func refuse(_ code: String, _ message: String) -> Never {
  send(["ok": false, "code": code, "message": message])
}

func ok(_ fields: [String: Any] = [:]) -> Never {
  var answer = fields
  answer["ok"] = true
  send(answer)
}

let noAccess = "Brega has no access to Reminders. Turn it on in System Settings > Privacy & Security > Reminders."

// MARK: Access, read without asking

func accessWord(_ status: EKAuthorizationStatus) -> String {
  if #available(macOS 14.0, *) {
    switch status {
    case .fullAccess: return "allowed"
    case .notDetermined: return "not_determined"
    case .restricted: return "restricted"
    default: return "denied"
    }
  }
  switch status {
  case .notDetermined: return "not_determined"
  case .restricted: return "restricted"
  case .denied: return "denied"
  default: return "allowed"
  }
}

func accessNow() -> String {
  accessWord(EKEventStore.authorizationStatus(for: .reminder))
}

// MARK: Days

/// The calendar every day is read and written in: Gregorian (EventKit refuses
/// any other for a due date), in the Mac's own time zone.
let gregorian: Calendar = {
  var c = Calendar(identifier: .gregorian)
  c.timeZone = .current
  return c
}()

// MARK: What comes in

let dayPattern = try! NSRegularExpression(pattern: "^\\d{4}-\\d{2}-\\d{2}$")
let timePattern = try! NSRegularExpression(pattern: "^([01]\\d|2[0-3]):[0-5]\\d$")

func matches(_ pattern: NSRegularExpression, _ text: String) -> Bool {
  pattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
}

/// A day as year, month and day, if it is a real one.
func dayParts(_ text: String) -> (Int, Int, Int)? {
  guard matches(dayPattern, text) else { return nil }
  let p = text.split(separator: "-").compactMap { Int($0) }
  var c = DateComponents()
  c.year = p[0]
  c.month = p[1]
  c.day = p[2]
  guard let date = gregorian.date(from: c) else { return nil }
  let back = gregorian.dateComponents([.year, .month, .day], from: date)
  return back.year == p[0] && back.month == p[1] && back.day == p[2] ? (p[0], p[1], p[2]) : nil
}

func timeParts(_ text: String) -> (Int, Int)? {
  guard matches(timePattern, text) else { return nil }
  let p = text.split(separator: ":").compactMap { Int($0) }
  return (p[0], p[1])
}

/// A field that is text, null, or left out. Anything else is refused.
enum Field {
  case missing, null, text(String)
}

func field(_ object: [String: Any], _ key: String) -> Field? {
  guard let value = object[key] else { return .missing }
  if value is NSNull { return .null }
  if let text = value as? String { return .text(text) }
  return nil
}

/// Plain text: no control characters, and on one line unless `lines`.
func plain(_ text: String, lines: Bool) -> Bool {
  for scalar in text.unicodeScalars {
    if lines && (scalar == "\n" || scalar == "\t") { continue }
    if scalar.properties.generalCategory == .control { return false }
    if scalar == "\u{2028}" || scalar == "\u{2029}" { return false }
  }
  return true
}

func title(_ text: String) -> String {
  guard !text.trimmingCharacters(in: .whitespaces).isEmpty, plain(text, lines: false) else {
    refuse("bad_input", "A reminder needs a title, on one line.")
  }
  return text
}

func note(_ text: String) -> String {
  guard plain(text, lines: true) else { refuse("bad_input", "A note is plain text.") }
  return text
}

// MARK: The fence

/// The lists file's name (REMINDER_LISTS_FILE in types.ts), and the end of this
/// helper's own ID after Brega's (HELPER_ID in place.ts).
let listsFileName = "reminder-lists.json"
let ownIDEnd = ".reminders"

/// The lists file in Brega's own data folder, fixed: Application Support in
/// this user's home, in the folder named by Brega's app ID, which is this
/// helper's own ID without its end (dataFolder() in src/store/index.ts, as
/// installed). The home comes from the user's account, not the environment.
/// Never a path from the request. No ID of that shape, or no home: none.
func listsFile() -> String? {
  guard let own = Bundle.main.bundleIdentifier, own.hasSuffix(ownIDEnd), own.count > ownIDEnd.count,
    let account = getpwuid(getuid()), let home = account.pointee.pw_dir
  else { return nil }
  let appID = String(own.dropLast(ownIDEnd.count))
  return URL(fileURLWithPath: String(cString: home), isDirectory: true)
    .appendingPathComponent("Library", isDirectory: true)
    .appendingPathComponent("Application Support", isDirectory: true)
    .appendingPathComponent(appID, isDirectory: true)
    .appendingPathComponent(listsFileName).path
}

/// The IDs of the two lists the lists file names. Unreadable, or none: no list.
func chosenLists() -> [String] {
  guard let file = listsFile(), let data = FileManager.default.contents(atPath: file),
    let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  else { return [] }
  return ["personal", "shared"].compactMap { role in
    guard let list = object[role] as? [String: Any], let id = list["id"] as? String, !id.isEmpty else { return nil }
    return id
  }
}

/// The list a request names, if Brega's lists file names it and it is still in Reminders.
func fencedList(_ request: [String: Any], _ store: EKEventStore) -> EKCalendar {
  guard let id = request["list"] as? String, chosenLists().contains(id) else { refuse("not_allowed", "That list isn't one Brega's Settings names.") }
  guard let list = store.calendar(withIdentifier: id), list.allowedEntityTypes.contains(.reminder) else {
    refuse("list_gone", "That list is no longer in Reminders. Pick another in Brega's Settings.")
  }
  return list
}

/// A reminder in the fenced list, by its ID.
func reminderIn(_ list: EKCalendar, _ request: [String: Any], _ store: EKEventStore) -> EKReminder {
  guard let id = request["id"] as? String, !id.isEmpty else { refuse("bad_input", "Which reminder? Its ID is missing.") }
  guard let item = store.calendarItem(withIdentifier: id) as? EKReminder else {
    refuse("not_found", "No such reminder in that list.")
  }
  guard item.calendar?.calendarIdentifier == list.calendarIdentifier else {
    refuse("not_allowed", "That reminder isn't in that list.")
  }
  return item
}

// MARK: Reminders as the bridge sees them

func two(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }

/// A reminder's day and time as the Mac sees them: Gregorian, and a time in
/// the Mac's own time zone, whatever zone it was set in (by someone away,
/// say). A day alone stays the day it names.
func when(_ due: DateComponents) -> (day: String, time: String?)? {
  guard let y = due.year, let m = due.month, let d = due.day else { return nil }
  var c = DateComponents()
  c.year = y
  c.month = m
  c.day = d
  c.hour = due.hour
  c.minute = due.hour == nil ? nil : (due.minute ?? 0)
  var given = due.calendar ?? gregorian
  given.timeZone = due.hour == nil ? .current : (due.timeZone ?? .current)
  guard let date = given.date(from: c) else {
    return ("\(y)-\(two(m))-\(two(d))", due.hour.map { "\(two($0)):\(two(due.minute ?? 0))" })
  }
  let here = gregorian.dateComponents([.year, .month, .day, .hour, .minute], from: date)
  let day = "\(here.year ?? y)-\(two(here.month ?? m))-\(two(here.day ?? d))"
  return (day, due.hour == nil ? nil : "\(two(here.hour ?? 0)):\(two(here.minute ?? 0))")
}

func shape(_ r: EKReminder) -> [String: Any] {
  var day: Any = NSNull()
  var time: Any = NSNull()
  if let due = r.dueDateComponents, let w = when(due) {
    day = w.day
    if let t = w.time { time = t }
  }
  let words = r.notes ?? ""
  return [
    "id": r.calendarItemIdentifier,
    "title": r.title ?? "",
    "note": words.isEmpty ? NSNull() : words,
    "day": day,
    "time": time,
  ]
}

/// Set a reminder's day and time, and its alert: one at the time, none for a day alone.
func setWhen(_ r: EKReminder, day: String?, time: String?) {
  for alarm in r.alarms ?? [] { r.removeAlarm(alarm) }
  guard let day else {
    if time != nil { refuse("bad_input", "A time needs a day.") }
    r.dueDateComponents = nil
    return
  }
  guard let (y, m, d) = dayParts(day) else { refuse("bad_input", "A day is written YYYY-MM-DD.") }
  // A day alone has no time zone: a floating date, the same day anywhere.
  var c = DateComponents()
  c.calendar = gregorian
  c.year = y
  c.month = m
  c.day = d
  if let time {
    guard let (h, min) = timeParts(time) else { refuse("bad_input", "A time is written HH:MM, 24-hour.") }
    c.timeZone = .current
    c.hour = h
    c.minute = min
    if let at = gregorian.date(from: c) { r.addAlarm(EKAlarm(absoluteDate: at)) }
  }
  r.dueDateComponents = c
}

// MARK: The requests

func run(_ request: [String: Any]) {
  let op = request["op"] as? String ?? ""
  if op == "access" { ok(["access": accessNow()]) }

  if op == "ask_for_access" {
    let store = EKEventStore()
    // Answered on the main queue, as everything else is, so the time limit and
    // this reply can't both answer.
    let answer: (Bool, Error?) -> Void = { _, _ in DispatchQueue.main.async { ok(["access": accessNow()]) } }
    if #available(macOS 14.0, *) {
      store.requestFullAccessToReminders(completion: answer)
    } else {
      store.requestAccess(to: .reminder, completion: answer)
    }
    return
  }

  guard ["all_lists", "make_list", "add", "read", "change", "remove"].contains(op) else {
    refuse("bad_input", "Not a request the helper knows.")
  }
  // Nothing below runs, and no event store is made, unless access is allowed.
  guard accessNow() == "allowed" else { refuse("no_access", noAccess) }
  let store = EKEventStore()

  switch op {
  case "all_lists":
    let lists = store.calendars(for: .reminder).map { ["id": $0.calendarIdentifier, "name": $0.title] }
    ok(["lists": lists])

  case "make_list":
    guard let name = request["name"] as? String, !name.trimmingCharacters(in: .whitespaces).isEmpty, plain(name, lines: false) else {
      refuse("bad_input", "A list needs a name, on one line.")
    }
    let list = EKCalendar(for: .reminder, eventStore: store)
    list.title = name
    guard let source = store.defaultCalendarForNewReminders()?.source ?? store.sources.first(where: { $0.sourceType == .local }) else {
      refuse("failed", "Reminders has no place to keep a new list.")
    }
    list.source = source
    do { try store.saveCalendar(list, commit: true) } catch { refuse("failed", "Reminders didn't make the list: \(error.localizedDescription)") }
    ok(["list": ["id": list.calendarIdentifier, "name": list.title]])

  case "read":
    let list = fencedList(request, store)
    let asked = request["limit"] as? Int ?? 0
    let limit = max(0, min(asked, readCap))
    let open = store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: [list])
    store.fetchReminders(matching: open) { found in
      let mine = (found ?? []).filter { !$0.isCompleted && $0.calendar?.calendarIdentifier == list.calendarIdentifier }
      let shaped = mine.prefix(limit).map(shape)
      DispatchQueue.main.async { ok(["reminders": shaped]) }
    }

  case "add":
    let list = fencedList(request, store)
    guard let given = request["reminder"] as? [String: Any], case .text(let words)? = field(given, "title") else {
      refuse("bad_input", "A reminder needs a title, on one line.")
    }
    let r = EKReminder(eventStore: store)
    r.calendar = list
    r.title = title(words)
    switch field(given, "note") {
    case .text(let n)?: r.notes = n.isEmpty ? nil : note(n)
    case .null?, .missing?: break
    case nil: refuse("bad_input", "A note is plain text.")
    }
    guard let day = field(given, "day"), let time = field(given, "time") else { refuse("bad_input", "A day and a time are text.") }
    let d: String? = if case .text(let t) = day { t } else { nil }
    let t: String? = if case .text(let x) = time { x } else { nil }
    setWhen(r, day: d, time: t)
    do { try store.save(r, commit: true) } catch { refuse("failed", "Reminders didn't add it: \(error.localizedDescription)") }
    ok(["reminder": shape(r)])

  case "change":
    let list = fencedList(request, store)
    let r = reminderIn(list, request, store)
    guard let change = request["change"] as? [String: Any] else { refuse("bad_input", "Nothing to change.") }
    switch field(change, "title") {
    case .text(let words)?: r.title = title(words)
    case .missing?: break
    default: refuse("bad_input", "A reminder needs a title, on one line.")
    }
    switch field(change, "note") {
    case .text(let n)?: r.notes = n.isEmpty ? nil : note(n)
    case .null?: r.notes = nil
    case .missing?: break
    case nil: refuse("bad_input", "A note is plain text.")
    }
    guard let day = field(change, "day"), let time = field(change, "time") else { refuse("bad_input", "A day and a time are text.") }
    if case .missing = day, case .missing = time {
      // Its day and time stay as they are.
    } else {
      let now = shape(r)
      let d: String? = switch day {
      case .text(let x): x
      case .null: nil
      case .missing: now["day"] as? String
      }
      let t: String? = switch time {
      case .text(let x): x
      case .null: nil
      case .missing: now["time"] as? String
      }
      setWhen(r, day: d, time: t)
    }
    do { try store.save(r, commit: true) } catch { refuse("failed", "Reminders didn't change it: \(error.localizedDescription)") }
    ok(["reminder": shape(r)])

  case "remove":
    let list = fencedList(request, store)
    let r = reminderIn(list, request, store)
    do { try store.remove(r, commit: true) } catch { refuse("failed", "Reminders didn't delete it: \(error.localizedDescription)") }
    ok()

  default:
    refuse("bad_input", "Not a request the helper knows.")
  }
}

// MARK: Start

// It ends on its own if it takes too long, so a stuck one never lingers. The
// clock starts now, before its input is read (an input that never ends can't
// hold it), with the longer limit until it knows the request. The limits
// fire off the main queue, so a main queue that is stuck can't hold them up;
// the one-answer lock keeps them from answering twice.
let started = DispatchTime.now()
func endAfter(_ seconds: Double) {
  DispatchQueue.global().asyncAfter(deadline: started + seconds) {
    refuse("failed", "Reminders didn't answer in time.")
  }
}
endAfter(askSeconds)

// One request on standard input: its first line.
let input = FileHandle.standardInput.readDataToEndOfFile()
let firstLine = input.split(separator: 0x0A, maxSplits: 1, omittingEmptySubsequences: false).first ?? Data()
guard let request = (try? JSONSerialization.jsonObject(with: Data(firstLine))) as? [String: Any] else {
  refuse("bad_input", "The helper couldn't read the request.")
}
if (request["op"] as? String) != "ask_for_access" { endAfter(otherSeconds) }
DispatchQueue.main.async { run(request) }
dispatchMain()
