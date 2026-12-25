# YuktiOps Frontend: Typography and Logo Size Report

**Date:** 25 December 2026
**Scope:** The YuktiOps web app. The public website is not included.

## 1. Summary

The app uses one typeface, **Plus Jakarta Sans**, and 14 px is its most common text size. The full logo is displayed at 24 px high.

## 2. Typefaces

| Use | Typeface |
|---|---|
| All interface text and headings | Plus Jakarta Sans |
| Monospaced text, such as code | System monospace (SF Mono, Menlo or the device default) |

## 3. Font sizes

Pixel values assume the standard 16 px browser base. "Occurrences" counts how often each size is set in the source code, not how often it appears on screen.

| Size | Main use | Occurrences |
|---|---|---|
| 10 px | Search shortcut hint | 1 |
| 11 px | Sidebar section labels, chart legends, badges | 6 |
| 12 px | Small text | 60 |
| 13 px | Small buttons, search box, dashboard panel titles | 4 |
| **14 px** | **Body text and forms** | **297** |
| 16 px | Larger body text | 76 |
| 18 px | Headings | 6 |
| 20 px | Headings | 3 |
| 24 px | Headings | 8 |
| 30 px | Largest headings | 2 |

Chart axis labels are also 12 px, set separately in the chart component.

## 4. Logo sizes

| Placement | Width × height |
|---|---|
| Sidebar, admin area, sign-in and account-suspended screens | about 150 × 24 px |
| Collapsed sidebar (mark only) | about 38 × 18 px |
| Sign-in screen background (faint mark) | 576 px wide |

The logo has separate light and dark theme versions at the same size.

## 5. Observation

The app sets text at 10, 11 and 13 px in addition to the standard sizes. Text at 10 and 11 px can be hard to read, so consider a 12 px minimum.
