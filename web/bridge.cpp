#include "bridge.hpp"

#include "orderbook/book.hpp"
#include "orderbook/trace.hpp"

#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace {

struct Session {
    std::vector<ob::Trade> trades;
    ob::Book book{[this](const ob::Trade& t) { trades.push_back(t); }};
    std::vector<ob::TraceEvent> events;
    // Ids in the generated session assume that nobody else sends orders. The
    // visitor can, so each generated id is mapped to the one the book returned.
    std::vector<ob::OrderId> ids;
    std::size_t next{0};
    ob::OrderId last_id{0};
};

Session* session = nullptr;
std::string reply;

Session& current() {
    if (session == nullptr) {
        session = new Session();
    }
    return *session;
}

ob::Side to_side(int side) { return side == 0 ? ob::Side::Buy : ob::Side::Sell; }

const char* report(const char* op, ob::OrderId id, int side, std::int64_t price,
                   std::uint64_t quantity, bool ok) {
    Session& s = current();
    reply = std::string("{\"op\":\"") + op + "\",\"id\":" + std::to_string(id) +
            ",\"side\":" + std::to_string(side) + ",\"price\":" + std::to_string(price) +
            ",\"quantity\":" + std::to_string(quantity) + ",\"ok\":" + (ok ? "true" : "false") +
            ",\"trades\":[";
    for (std::size_t i = 0; i < s.trades.size(); ++i) {
        const ob::Trade& t = s.trades[i];
        reply += (i == 0 ? "[" : ",[") + std::to_string(t.taker) + "," +
                 std::to_string(t.maker) + "," + std::to_string(t.price) + "," +
                 std::to_string(t.quantity) + "]";
    }
    reply += "]}";
    return reply.c_str();
}

void append_levels(const ob::Book::Depth& depth) {
    reply += "[";
    for (std::size_t i = 0; i < depth.size(); ++i) {
        reply += (i == 0 ? "[" : ",[") + std::to_string(depth[i].first) + "," +
                 std::to_string(depth[i].second) + "]";
    }
    reply += "]";
}

}  // namespace

const char* session_reset(int seed, int events) {
    delete session;
    session = new Session();
    ob::GeneratorOptions options{};
    options.seed = static_cast<std::uint64_t>(seed);
    options.events = static_cast<std::uint64_t>(events);
    session->events = ob::generate(options);
    session->ids.assign(session->events.size() + 1, 0);
    return book_state(0);
}

const char* order_limit(int side, int price, int quantity) {
    Session& s = current();
    s.trades.clear();
    s.last_id = s.book.add_limit(to_side(side), price, static_cast<ob::Quantity>(quantity));
    return report("L", s.last_id, side, price, static_cast<std::uint64_t>(quantity), true);
}

const char* order_market(int side, int quantity) {
    Session& s = current();
    s.trades.clear();
    // add_market returns the filled quantity, not the id, but it always takes
    // the next one.
    ++s.last_id;
    s.book.add_market(to_side(side), static_cast<ob::Quantity>(quantity));
    return report("M", s.last_id, side, 0, static_cast<std::uint64_t>(quantity), true);
}

const char* order_cancel(int id) {
    Session& s = current();
    s.trades.clear();
    const bool ok = s.book.cancel(static_cast<ob::OrderId>(id));
    return report("C", static_cast<ob::OrderId>(id), 0, 0, 0, ok);
}

const char* flow_step() {
    Session& s = current();
    if (s.next >= s.events.size()) {
        return nullptr;
    }
    const ob::TraceEvent e = s.events[s.next++];
    const int side = e.side == ob::Side::Buy ? 0 : 1;
    const char* out = nullptr;
    if (e.op == 'L') {
        out = order_limit(side, static_cast<int>(e.price), static_cast<int>(e.quantity));
        s.ids[e.id] = s.last_id;
    } else if (e.op == 'M') {
        out = order_market(side, static_cast<int>(e.quantity));
    } else {
        out = order_cancel(static_cast<int>(s.ids[e.id]));
    }
    return out;
}

const char* book_state(int levels) {
    const Session& s = current();
    const auto count = static_cast<std::size_t>(levels);
    reply = "{\"orders\":" + std::to_string(s.book.order_count()) +
            ",\"bidLevels\":" + std::to_string(s.book.level_count(ob::Side::Buy)) +
            ",\"askLevels\":" + std::to_string(s.book.level_count(ob::Side::Sell)) +
            ",\"step\":" + std::to_string(s.next) + ",\"bids\":";
    append_levels(s.book.depth(ob::Side::Buy, count));
    reply += ",\"asks\":";
    append_levels(s.book.depth(ob::Side::Sell, count));
    reply += "}";
    return reply.c_str();
}

const char* session_csv() {
    reply = "ts_ns,op,side,price,quantity,id\n";
    for (const ob::TraceEvent& e : current().events) {
        reply += std::to_string(e.ts_ns) + "," + e.op + "," +
                 (e.side == ob::Side::Buy ? "B" : "S") + "," + std::to_string(e.price) + "," +
                 std::to_string(e.quantity) + "," + std::to_string(e.id) + "\n";
    }
    return reply.c_str();
}
