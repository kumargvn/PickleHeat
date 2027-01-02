import Foundation

// Heat times, open play and chat safety: models and API calls.

/// When and where a heat plays, on a local clock ("2027-01-05T18:30").
struct PlayTime: Codable, Hashable {
    var at: String
    var place: String
}

struct BestTime: Codable, Hashable, Identifiable {
    var slot: String
    var playerIds: [String]
    var id: String { slot }
}

struct HeatTimes: Codable, Hashable {
    var days: [String]
    var byPlayer: [String: [String]]
    var best: [BestTime]
}

struct OpenGame: Codable, Hashable, Identifiable {
    var id: String
    var hostId: String
    var playerIds: [String]
    var at: String
    var place: String
    var city: String
    var state: String
    var format: String
    var spots: Int
    var minRating: Double?
    var maxRating: Double?
    var note: String
    var chatId: String
    var status: String

    var spotsLeft: Int { max(0, spots - playerIds.count) }
    var address: String { [place, city, state].filter { !$0.isEmpty }.joined(separator: ", ") }
    var ratingRange: String {
        switch (minRating, maxRating) {
        case let (lo?, hi?): return String(format: "%.2f–%.2f", lo, hi)
        case let (lo?, nil): return String(format: "%.2f+", lo)
        case let (nil, hi?): return String(format: "up to %.2f", hi)
        default: return "Open"
        }
    }
}

struct GamesPayload: Codable, Hashable {
    var games: [OpenGame]
    var players: Players
}

struct GamePayload: Codable, Hashable {
    var game: OpenGame
    var players: Players
}

struct BlockedPlayer: Codable, Hashable, Identifiable {
    var id: String
    var name: String
}

/// Parts of a day a player can pick.
enum DayPart: String, CaseIterable, Identifiable {
    case early, morning, afternoon, evening
    var id: String { rawValue }
    var title: String { rawValue.prefix(1).uppercased() + rawValue.dropFirst() }
    var hours: String {
        switch self {
        case .early: return "6–9 AM"
        case .morning: return "9–12"
        case .afternoon: return "12–5"
        case .evening: return "5–10"
        }
    }
    var suggestedTime: String {
        switch self {
        case .early: return "07:00"
        case .morning: return "09:30"
        case .afternoon: return "14:00"
        case .evening: return "18:00"
        }
    }
}

/// Times on the clock at the court. They carry no zone, so they're read and written in the phone's own.
enum LocalClock {
    private static func formatter(_ format: String, posix: Bool) -> DateFormatter {
        let f = DateFormatter()
        if posix {
            f.locale = Locale(identifier: "en_US_POSIX")
            f.calendar = Calendar(identifier: .gregorian)
        }
        f.dateFormat = format
        return f
    }

    static func date(_ at: String) -> Date? { formatter("yyyy-MM-dd'T'HH:mm", posix: true).date(from: at) }
    static func day(_ d: Date) -> String { formatter("yyyy-MM-dd", posix: true).string(from: d) }
    static func time(_ d: Date) -> String { formatter("HH:mm", posix: true).string(from: d) }
    static func pretty(_ at: String) -> String {
        guard let d = date(at) else { return at }
        return "\(formatter("EEE, MMM d", posix: false).string(from: d)) at \(d.formatted(date: .omitted, time: .shortened))"
    }
}

extension APIClient {
    private struct OK: Decodable { var ok: Bool? }

    func setTimes(_ groupID: String, slots: [String]) async throws -> HeatTimes {
        struct R: Decodable { var times: HeatTimes }
        let r: R = try await request("PUT", "/v1/groups/\(groupID)/times", ["slots": slots])
        return r.times
    }

    func setPlay(_ groupID: String, at: Date, place: String) async throws {
        struct R: Decodable { var group: PlayGroup }
        let _: R = try await request("PUT", "/v1/groups/\(groupID)/play", ["date": LocalClock.day(at), "time": LocalClock.time(at), "place": place])
    }

    func clearPlay(_ groupID: String) async throws {
        struct R: Decodable { var group: PlayGroup }
        let _: R = try await request("DELETE", "/v1/groups/\(groupID)/play")
    }

    func games() async throws -> GamesPayload { try await request("GET", "/v1/games") }
    func game(_ id: String) async throws -> GamePayload { try await request("GET", "/v1/games/\(id)") }
    func joinGame(_ id: String) async throws -> GamePayload { try await request("POST", "/v1/games/\(id)/join") }
    func leaveGame(_ id: String) async throws -> GamePayload { try await request("POST", "/v1/games/\(id)/leave") }

    func createGame(_ fields: [String: Any]) async throws -> OpenGame {
        struct R: Decodable { var game: OpenGame }
        let r: R = try await request("POST", "/v1/games", fields)
        return r.game
    }

    func reportMessage(_ chatID: String, messageID: String) async throws {
        let _: OK = try await request("POST", "/v1/chats/\(chatID)/messages/\(messageID)/report", ["reason": "abuse"])
    }

    func removeMessage(_ chatID: String, messageID: String) async throws {
        let _: OK = try await request("DELETE", "/v1/chats/\(chatID)/messages/\(messageID)")
    }

    func block(_ userID: String) async throws { let _: Me = try await request("POST", "/v1/blocks", ["userId": userID]) }
    func unblock(_ userID: String) async throws { let _: Me = try await request("DELETE", "/v1/blocks/\(userID)") }
}
