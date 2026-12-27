#pragma once

// Small text interface between the page and ob::Book. Every call returns JSON.
// The browser build exports these functions and tests/web/native_driver.cpp
// links the same file, so both can be compared line by line.

extern "C" {

// Empties the book and prepares a generated session for flow_step.
const char* session_reset(int seed, int events);

// side: 0 buy, 1 sell.
const char* order_limit(int side, int price, int quantity);
const char* order_market(int side, int quantity);
const char* order_cancel(int id);

// Applies the next event of the generated session, or returns null at the end.
const char* flow_step();

// Best levels of both sides and the size of the book.
const char* book_state(int levels);

// The generated session in the CSV format of the command line tool.
const char* session_csv();

}
