// Native side of tests/web/compare.mjs. Reads one command per line and prints
// what web/bridge.cpp answers.

#include "../../web/bridge.hpp"

#include <iostream>
#include <string>

int main() {
    std::string op;
    int a = 0;
    int b = 0;
    int c = 0;
    while (std::cin >> op >> a >> b >> c) {
        const char* out = nullptr;
        if (op == "reset") {
            out = session_reset(a, b);
        } else if (op == "limit") {
            out = order_limit(a, b, c);
        } else if (op == "market") {
            out = order_market(a, b);
        } else if (op == "cancel") {
            out = order_cancel(a);
        } else if (op == "state") {
            out = book_state(a);
        } else {
            std::cerr << "unknown command " << op << '\n';
            return 1;
        }
        std::cout << out << '\n';
    }
    return 0;
}
