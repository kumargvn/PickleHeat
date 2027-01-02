import SwiftUI

// MARK: heat times

/// My heat's game time: tap when you can play, see what suits most, set it for everyone.
struct HeatTimesView: View {
    @EnvironmentObject var model: AppModel
    let group: PlayGroup
    let players: Players
    let venue: String
    let reload: () async -> Void
    @State private var times: HeatTimes
    @State private var mine: Set<String>
    @State private var setting: SetTime?

    struct SetTime: Identifiable {
        let id = UUID()
        var at: Date
    }

    init(group: PlayGroup, times: HeatTimes, players: Players, venue: String, userID: String, reload: @escaping () async -> Void) {
        self.group = group
        self.players = players
        self.venue = venue
        self.reload = reload
        _times = State(initialValue: times)
        _mine = State(initialValue: Set(times.byPlayer[userID] ?? []))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let play = group.play {
                Text("GAME TIME").font(.system(size: 11, weight: .heavy)).tracking(1.2).foregroundStyle(Theme.lime)
                Text(LocalClock.pretty(play.at)).font(Theme.display(17))
                if !play.place.isEmpty { Label(play.place, systemImage: "mappin.and.ellipse").font(.system(size: 14)) }
                HStack(spacing: 16) {
                    Button("Change") { setting = SetTime(at: LocalClock.date(play.at) ?? Date()) }.foregroundStyle(Theme.lime)
                    Button("Clear", role: .destructive) {
                        Task { await model.run { try await model.api.clearPlay(group.id) }; await reload() }
                    }
                }
                .font(.system(size: 14, weight: .semibold))
            } else {
                HStack {
                    Text("When can you play?").font(Theme.display(17))
                    Spacer()
                    Button("Set the time") { setting = SetTime(at: suggestion(times.best.first?.slot)) }.font(.system(size: 13, weight: .semibold)).foregroundStyle(Theme.lime)
                }
                Text("Tap every time you could play. The number is how many of you can.").font(.system(size: 13)).foregroundStyle(Theme.muted)
                grid
                ForEach(times.best) { b in
                    HStack {
                        VStack(alignment: .leading, spacing: 1) {
                            Text(title(b.slot)).font(.system(size: 14, weight: .semibold))
                            Text(b.playerIds.count == group.playerIds.count ? "Everyone can play" : "\(b.playerIds.count) of \(group.playerIds.count): \(b.playerIds.map { players.first($0) }.joined(separator: ", "))")
                                .font(.system(size: 12)).foregroundStyle(Theme.muted)
                        }
                        Spacer()
                        Button("Use this") { setting = SetTime(at: suggestion(b.slot)) }.font(.system(size: 14, weight: .bold)).foregroundStyle(Theme.lime)
                    }
                }
            }
        }
        .sheet(item: $setting) { s in
            SetHeatTimeSheet(at: s.at, place: group.play?.place ?? venue) { at, place in
                await model.run { try await model.api.setPlay(group.id, at: at, place: place) }
                await reload()
            }
        }
    }

    private var grid: some View {
        Grid(horizontalSpacing: 4, verticalSpacing: 4) {
            GridRow {
                Color.clear.frame(width: 62, height: 1)
                ForEach(DayPart.allCases) { p in
                    VStack(spacing: 0) {
                        Text(p.title).font(.system(size: 11, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.7)
                        Text(p.hours).font(.system(size: 9)).foregroundStyle(Theme.muted)
                    }
                }
            }
            ForEach(times.days, id: \.self) { day in
                GridRow {
                    Text(DateText.pretty(day)).font(.system(size: 11)).foregroundStyle(Theme.muted).frame(width: 62, alignment: .leading)
                    ForEach(DayPart.allCases) { p in cell("\(day):\(p.rawValue)", label: "\(DateText.pretty(day)) \(p.title)") }
                }
            }
        }
    }

    private func cell(_ slot: String, label: String) -> some View {
        let on = mine.contains(slot)
        let others = times.byPlayer.filter { $0.key != model.userID && $0.value.contains(slot) }.count
        let n = others + (on ? 1 : 0)
        return Button { toggle(slot) } label: {
            Text(n > 0 ? "\(n)" : " ").font(.system(size: 14, weight: .bold))
                .frame(maxWidth: .infinity, minHeight: 36)
                .foregroundStyle(on ? Theme.ink : Theme.text)
                .background(on ? Theme.lime : Theme.surface2, in: RoundedRectangle(cornerRadius: 8))
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(label), \(n) of \(group.playerIds.count) can play")
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func toggle(_ slot: String) {
        if mine.contains(slot) { mine.remove(slot) } else { mine.insert(slot) }
        let picked = mine
        Task {
            do {
                let next = try await model.api.setTimes(group.id, slots: picked.sorted())
                if picked == mine { times = next } // a later tap is already on its way
            } catch { model.errorMessage = error.localizedDescription }
        }
    }

    private func title(_ slot: String) -> String {
        let p = slot.split(separator: ":").map(String.init)
        return p.count == 2 ? "\(DateText.pretty(p[0])), \(p[1])" : slot
    }

    private func suggestion(_ slot: String?) -> Date {
        let p = (slot ?? "").split(separator: ":").map(String.init)
        guard p.count == 2, let part = DayPart(rawValue: p[1]) else { return Date().addingTimeInterval(86_400) }
        return LocalClock.date("\(p[0])T\(part.suggestedTime)") ?? Date()
    }
}

struct SetHeatTimeSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State var at: Date
    @State var place: String
    let save: (Date, String) async -> Void

    var body: some View {
        NavigationStack {
            Form {
                DatePicker("Time", selection: $at, in: Calendar.current.startOfDay(for: Date())...)
                TextField("Courts", text: $place)
            }
            .navigationTitle("Time and place")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Tell everyone") { Task { await save(at, place); dismiss() } } }
            }
        }
        .presentationDetents([.medium])
    }
}

// MARK: open play

struct GameRoute: Hashable { let id: String }

/// One-off games near you: take a spot or post your own.
struct OpenPlayList: View {
    @EnvironmentObject var model: AppModel
    @State private var payload: GamesPayload?
    @State private var failed = false
    @State private var posting = false

    var body: some View {
        VStack(spacing: 14) {
            Button("Post a game") { posting = true }.buttonStyle(PrimaryButtonStyle())
            if let p = payload {
                if p.games.isEmpty {
                    EmptyState(title: "No open games right now", message: "Post the first one: a time, a court and how many spots.")
                }
                ForEach(p.games) { g in
                    NavigationLink(value: GameRoute(id: g.id)) { row(g, p.players) }.buttonStyle(.plain)
                }
            } else if failed {
                EmptyState(title: "Couldn't load games", message: "Check your connection and open this again.")
            } else {
                ProgressView().padding(.top, 30)
            }
        }
        .task { await load() }
        .onAppear { if payload != nil { Task { await load() } } }
        .sheet(isPresented: $posting, onDismiss: { Task { await load() } }) { NavigationStack { PostGameView() } }
    }

    private func load() async {
        do { payload = try await model.api.games(); failed = false } catch { failed = payload == nil }
    }

    private func row(_ g: OpenGame, _ players: Players) -> some View {
        HStack(spacing: 12) {
            IconTile(systemName: "figure.pickleball", color: Theme.sky)
            VStack(alignment: .leading, spacing: 3) {
                Text(LocalClock.pretty(g.at)).font(.system(size: 15, weight: .semibold))
                Text(g.address).font(.system(size: 13)).foregroundStyle(Theme.muted).lineLimit(1)
                Text("\(g.playerIds.contains(model.userID) ? "You're in" : "\(g.spotsLeft) open") · DUPR \(g.ratingRange) · \(players.first(g.hostId))")
                    .font(.system(size: 12)).foregroundStyle(Theme.lime)
            }
            Spacer()
        }
        .card(padding: 12, radius: 18)
    }
}

struct GameDetailView: View {
    @EnvironmentObject var model: AppModel
    let gameID: String
    @State private var payload: GamePayload?
    @State private var confirmLeave = false

    var body: some View {
        ScrollView {
            if let p = payload {
                let g = p.game
                let mine = g.playerIds.contains(model.userID), host = g.hostId == model.userID
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(g.status != "open" ? "Cancelled" : g.spotsLeft > 0 ? "\(g.spotsLeft) open" : "Full").font(.system(size: 12, weight: .bold)).foregroundStyle(Theme.sky)
                        Text(LocalClock.pretty(g.at)).font(Theme.display(24))
                        Label(g.address, systemImage: "mappin.and.ellipse").font(.system(size: 14))
                        Label("DUPR \(g.ratingRange) · \(g.format.capitalized)", systemImage: "chart.line.uptrend.xyaxis").font(.system(size: 14))
                        if !g.note.isEmpty { Text(g.note).font(.system(size: 14)).foregroundStyle(Theme.muted) }
                        if g.status == "open" {
                            if mine {
                                NavigationLink(value: ChatRoute(id: g.chatId)) { Label("Game chat", systemImage: "bubble.left.fill") }.buttonStyle(PrimaryButtonStyle())
                                Button(host ? "Cancel game" : "I can't make it") { confirmLeave = true }.font(.system(size: 14, weight: .semibold)).foregroundStyle(Theme.coral)
                            } else if g.spotsLeft > 0 {
                                Button("I'm in") { act { try await model.api.joinGame(gameID) } }.buttonStyle(PrimaryButtonStyle())
                            }
                        }
                    }
                    .card()
                    SectionHeader(title: "Players (\(g.playerIds.count)/\(g.spots))")
                    ForEach(g.playerIds, id: \.self) { id in
                        HStack {
                            Avatar(player: p.players[id])
                            Text(p.players.name(id)).font(.system(size: 15, weight: .semibold))
                            Spacer()
                            if id == g.hostId { Text("Host").font(.system(size: 12)).foregroundStyle(Theme.muted) }
                        }
                        .card(padding: 12, radius: 16)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 24)
                .confirmationDialog(host ? "Cancel this game? Everyone in it is told." : "Give up your spot?", isPresented: $confirmLeave, titleVisibility: .visible) {
                    Button(host ? "Cancel game" : "Leave game", role: .destructive) { act { try await model.api.leaveGame(gameID) } }
                    Button("Keep it", role: .cancel) {}
                }
            } else {
                ProgressView().padding(.top, 60)
            }
        }
        .screenBackground()
        .navigationTitle("Open play")
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.run { payload = try await model.api.game(gameID) } }
    }

    private func act(_ work: @escaping () async throws -> GamePayload) {
        Task { await model.run { payload = try await work() } }
    }
}

struct PostGameView: View {
    @EnvironmentObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var at = Date().addingTimeInterval(86_400)
    @State private var place = ""
    @State private var city = ""
    @State private var state = ""
    @State private var format = "doubles"
    @State private var spots = 4
    @State private var useRange = false
    @State private var minRating = 3.0
    @State private var maxRating = 4.0
    @State private var note = ""

    var body: some View {
        Form {
            Section {
                DatePicker("When", selection: $at, in: Date()...)
                TextField("Courts (park or club)", text: $place)
                TextField("City", text: $city)
                TextField("State (TX)", text: $state).textInputAutocapitalization(.characters)
            } footer: { Text("Other players see the time, the courts and your name.") }
            Section {
                Picker("Format", selection: $format) {
                    Text("Doubles").tag("doubles")
                    Text("Mixed").tag("mixed")
                    Text("Singles").tag("singles")
                }
                Stepper("Players, you included: \(spots)", value: $spots, in: 2...16)
                Toggle("Limit by DUPR", isOn: $useRange)
                if useRange {
                    Stepper(String(format: "From %.2f", minRating), value: $minRating, in: 1...maxRating, step: 0.25)
                    Stepper(String(format: "To %.2f", maxRating), value: $maxRating, in: minRating...8, step: 0.25)
                }
                TextField("Note (optional)", text: $note, axis: .vertical)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Theme.ink.ignoresSafeArea())
        .navigationTitle("Post a game")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Post") { Task { await post() } }
                    .disabled(place.trimmingCharacters(in: .whitespaces).isEmpty || state.trimmingCharacters(in: .whitespaces).isEmpty || model.busy)
            }
        }
    }

    private func post() async {
        var b: [String: Any] = ["date": LocalClock.day(at), "time": LocalClock.time(at), "place": place, "city": city, "state": state, "format": format, "spots": spots, "note": note]
        if useRange {
            b["minRating"] = minRating
            b["maxRating"] = maxRating
        }
        await model.run {
            _ = try await model.api.createGame(b)
            dismiss()
        }
    }
}
