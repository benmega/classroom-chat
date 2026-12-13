# Educational design

Why the Bit Shift page works the way it does.

## Bit Shift: thinking in binary

A student enters a number of Ducks, toggles bit ducks (1, 2, 4 ... 64) and, in the optional byte row, byte ducks (128 ... 2048) until their binary total equals it, then submits the exchange. The trade stays pending until an admin approves it, which deducts the Ducks, or rejects it. A student has one pending trade at a time.

The page shows each toggle as a binary pattern (`1000000b`), never its decimal value, and clicking a bit does not fill in the total. The student does the sum.

Reasons:
1. Active recall: remember the powers of 2 instead of reading them off the screen.
2. Binary fluency: read a pattern such as `10100000` as a quantity without translating step by step.
3. Mastery: the exchange rewards students who can do binary arithmetic.

Hiding the decimal value is a "desirable difficulty": harder tasks tend to give better long-term retention.

The shop's "auto bitshift" perk adds an Auto Calculate button that fills in the bits. It is a bought convenience, not the default.
