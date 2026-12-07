# How good the ready-made topics are

Measured 2026-12-07 with `engine/scripts/eval_topics.py` on public Open Images V7 photos (CC BY 2.0), never the user's.
2078 photos measured, 1000 in the bank (the bank is not measured). The photos are not shipped; `data/bank.npz` holds embeddings only.

Each topic's score limit (`min` in `topics.json`) was set on these same photos, partly by eye, so real results may be a
little worse. (A stricter automatic tuning, set on half and measured on the other half, gave an estimated 91 %.)

**Right** and **wrong**: matches people had checked for that label. **Unchecked**: nobody said either way; by eye,
about half are right. **Found**: share of the photos known to show the topic that landed in it.

- Of checked matches, 97 % are right (1564 of 1606).
- Counting half the 248 unchecked ones as right: about 91 %. Counting none: 84 %. Target: 90 %.

Dropped, short of the target after rewording: **City, Concerts, Selfies, Art & drawings**. All can still be searched for.

| Topic | Right | Wrong | Unchecked | Found |
|---|---|---|---|---|
| Beach | 40 | 1 | 7 | 82 % |
| Mountains | 46 | 1 | 17 | 73 % |
| Lakes & rivers | 34 | 3 | 6 | 38 % |
| Waterfalls | 36 | 0 | 6 | 92 % |
| Forest | 33 | 2 | 2 | 55 % |
| Snow | 42 | 0 | 1 | 68 % |
| Sunsets | 33 | 1 | 2 | 85 % |
| Fireworks | 20 | 0 | 3 | 100 % |
| Flowers | 87 | 6 | 5 | 70 % |
| Plants & gardens | 44 | 1 | 42 | 64 % |
| Dogs | 74 | 0 | 2 | 94 % |
| Cats | 48 | 0 | 2 | 98 % |
| Birds | 73 | 2 | 16 | 85 % |
| Wild animals | 52 | 4 | 9 | 42 % |
| Sea life | 52 | 3 | 2 | 80 % |
| Food | 77 | 2 | 65 | 60 % |
| Cakes & desserts | 87 | 2 | 5 | 69 % |
| Drinks | 9 | 0 | 3 | 16 % |
| Birthdays | 48 | 1 | 3 | 83 % |
| Weddings | 36 | 0 | 6 | 92 % |
| Christmas | 44 | 2 | 2 | 85 % |
| Sports | 59 | 2 | 4 | 32 % |
| Swimming | 48 | 1 | 5 | 69 % |
| Camping | 12 | 0 | 2 | 23 % |
| Cycling | 48 | 2 | 2 | 77 % |
| Cars | 107 | 3 | 2 | 76 % |
| Trains | 45 | 0 | 1 | 94 % |
| Airplanes | 36 | 0 | 4 | 73 % |
| Boats | 33 | 1 | 2 | 48 % |
| Bridges | 37 | 2 | 4 | 73 % |
| Landmarks | 31 | 0 | 2 | 47 % |
| Rooms & interiors | 22 | 0 | 3 | 34 % |
| Babies | 22 | 0 | 4 | 43 % |
| Group photos | 11 | 0 | 4 | 20 % |
| Documents | 19 | 0 | 2 | 39 % |
| Screenshots | 19 | 0 | 1 | 39 % |
