# How well picx tells people apart

Measured 2026-12-07 with `engine/scripts/eval_people.py`, on freely licensed Wikimedia Commons photos of public
officials: 30 people, 197 faces (photos with one face, or one much bigger than the rest). The photos are not shipped.

At the limit picx uses (`JOIN_MIN = 0.48`, `JOIN_MARGIN = 0.05`):

| | Grouped faces that are right (target 98 %) | Faces grouped | Groups per person | People with a group of 5+ |
|---|---|---|---|---|
| People used for tuning (15) | 100 % | 61 % | 0.80 | 47 % |
| Other people (15) | 98.6 % | 75 % | 0.87 | 53 % |
| All 30 together | 98.5 % | 69 % | 0.83 | 50 % |

- Two of the 30-person groups had one wrong photo each. Some are mistakes in the test photos' labels: the tag names
  somebody else in the picture.
- Counting only photos with a single face (18 people, 122 faces), no face was in the wrong group at any limit tried.
- picx errs on the side of leaving faces out: about 3 in 10 join nobody. These test photos are hard (few per person,
  taken years apart); family photos, with many of each person, should do better.

**Limits of this check.** It is small: one wrong face moves the result by 0.7 points. The people are adults and unrelated.
Children, siblings, masks and side views were not measured and are expected to be worse.
