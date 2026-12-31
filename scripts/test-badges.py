#!/usr/bin/env python3
"""Draw the README's test badges from the logs of a Tests run.

The badges job of .github/workflows/regression.yml runs this on main and publishes the output on the badges
branch. The counts come from the logs only when every job passed; otherwise the last published ones stay and
the first badge says "failing".
"""
import argparse
import json
from pathlib import Path
import re

COUNTS = {                                              # log name and the line that ends each suite's run
    "browser": ("browser.log", r"^\s+(\d+) passed \("),
    "backend": ("backend-*.log", r"^Passed!.*\bPassed:\s+(\d+)"),
    "frontend": ("frontend.log", r"^\S+ pass (\d+)$"),
}
BADGES = [                                              # key, icon, icon colour, label, value colour
    ("browser", "googlechrome", "#4285f4", "Browser Tests", "#4285f4"),
    ("backend", "dotnet", "#9780e5", "Backend Tests", "#512bd4"),
    ("frontend", "typescript", "#3178c6", "Frontend Tests", "#3178c6"),
]
# Icon outlines from Simple Icons (CC0).
ICONS = {
    "github": "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12",
    "googlechrome": "M12 0C8.21 0 4.831 1.757 2.632 4.501l3.953 6.848A5.454 5.454 0 0 1 12 6.545h10.691A12 12 0 0 0 12 0zM1.931 5.47A11.943 11.943 0 0 0 0 12c0 6.012 4.42 10.991 10.189 11.864l3.953-6.847a5.45 5.45 0 0 1-6.865-2.29zm13.342 2.166a5.446 5.446 0 0 1 1.45 7.09l.002.001h-.002l-5.344 9.257c.206.01.413.016.621.016 6.627 0 12-5.373 12-12 0-1.54-.29-3.011-.818-4.364zM12 16.364a4.364 4.364 0 1 1 0-8.728 4.364 4.364 0 0 1 0 8.728Z",
    "dotnet": "M24 8.77h-2.468v7.565h-1.425V8.77h-2.462V7.53H24zm-6.852 7.565h-4.821V7.53h4.63v1.24h-3.205v2.494h2.953v1.234h-2.953v2.604h3.396zm-6.708 0H8.882L4.78 9.863a2.896 2.896 0 0 1-.258-.51h-.036c.032.189.048.592.048 1.21v5.772H3.157V7.53h1.659l3.965 6.32c.167.261.275.442.323.54h.024c-.04-.233-.06-.629-.06-1.185V7.529h1.372zm-8.703-.693a.868.829 0 0 1-.869.829.868.829 0 0 1-.868-.83.868.829 0 0 1 .868-.828.868.829 0 0 1 .869.829Z",
    "typescript": "M1.125 0C.502 0 0 .502 0 1.125v21.75C0 23.498.502 24 1.125 24h21.75c.623 0 1.125-.502 1.125-1.125V1.125C24 .502 23.498 0 22.875 0zm17.363 9.75c.612 0 1.154.037 1.627.111a6.38 6.38 0 0 1 1.306.34v2.458a3.95 3.95 0 0 0-.643-.361 5.093 5.093 0 0 0-.717-.26 5.453 5.453 0 0 0-1.426-.2c-.3 0-.573.028-.819.086a2.1 2.1 0 0 0-.623.242c-.17.104-.3.229-.393.374a.888.888 0 0 0-.14.49c0 .196.053.373.156.529.104.156.252.304.443.444s.423.276.696.41c.273.135.582.274.926.416.47.197.892.407 1.266.628.374.222.695.473.963.753.268.279.472.598.614.957.142.359.214.776.214 1.253 0 .657-.125 1.21-.373 1.656a3.033 3.033 0 0 1-1.012 1.085 4.38 4.38 0 0 1-1.487.596c-.566.12-1.163.18-1.79.18a9.916 9.916 0 0 1-1.84-.164 5.544 5.544 0 0 1-1.512-.493v-2.63a5.033 5.033 0 0 0 3.237 1.2c.333 0 .624-.03.872-.09.249-.06.456-.144.623-.25.166-.108.29-.234.373-.38a1.023 1.023 0 0 0-.074-1.089 2.12 2.12 0 0 0-.537-.5 5.597 5.597 0 0 0-.807-.444 27.72 27.72 0 0 0-1.007-.436c-.918-.383-1.602-.852-2.053-1.405-.45-.553-.676-1.222-.676-2.005 0-.614.123-1.141.369-1.582.246-.441.58-.804 1.004-1.089a4.494 4.494 0 0 1 1.47-.629 7.536 7.536 0 0 1 1.77-.201zm-15.113.188h9.563v2.166H9.506v9.646H6.789v-9.646H3.375z",
}
NARROW = {**dict.fromkeys("il", 3.1), **dict.fromkeys("frt,", 4.4), " ": 3.9, "s": 5.7, "w": 9.0, "m": 10.7}


def count(logs, suite):
    """Tests passed in all of the suite's logs (the browser suite has one for each browser)."""
    name, line = COUNTS[suite]
    found = []
    for log in sorted(logs.rglob(name)):
        numbers = re.findall(line, log.read_text(encoding="utf-8", errors="replace"), re.M)
        if not numbers:
            raise SystemExit(f"{log}: no line with the number of passed tests")
        found.append(int(numbers[-1]))
    if not found:
        raise SystemExit(f"{suite}: no {name} in {logs}")
    return sum(found)


def width(text):
    """About as wide as Verdana 11px; textLength then makes any other font fit."""
    return round(sum(NARROW.get(c, 7.3) for c in text), 1)


def badge(icon, icon_colour, label, value, colour):
    label_width, value_width = width(label), width(value)
    left, total = round(label_width + 28, 1), round(label_width + value_width + 40, 1)

    def text(x, length, content):
        return f'<text x="{x}" y="14" textLength="{length}">{content}</text>'

    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="{total}" height="20" role="img" aria-label="{label}: {value}">
<title>{label}: {value}</title>
<clipPath id="r"><rect width="{total}" height="20" rx="4"/></clipPath>
<g clip-path="url(#r)"><rect width="{total}" height="20" fill="#000"/><rect x="{left}" width="{total}" height="20" fill="{colour}"/></g>
<svg x="5" y="3" width="14" height="14" viewBox="0 0 24 24"><path fill="{icon_colour}" d="{ICONS[icon]}"/></svg>
<g fill="#fff" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">{text(23, label_width, label)}{text(round(left + 6, 1), value_width, value)}</g>
</svg>
'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--logs", type=Path, required=True, help="Folder with the run's downloaded artifacts")
    parser.add_argument("--out", type=Path, required=True, help="Folder of the published badges; its counts.json is read and rewritten")
    parser.add_argument("--results", required=True, help="Results of the run's jobs, separated by spaces")
    args = parser.parse_args()
    passed = set(args.results.split()) <= {"success", "skipped"}
    stored = args.out / "counts.json"
    if passed:
        counts = {suite: count(args.logs, suite) for suite in COUNTS}
    elif stored.exists():
        counts = json.loads(stored.read_text())
    else:
        raise SystemExit("the run failed and no counts are published yet")
    args.out.mkdir(parents=True, exist_ok=True)
    stored.write_text(json.dumps(counts, indent=2) + "\n")
    status = ("passing", "#3fa31a") if passed else ("failing", "#d73a49")
    (args.out / "tests.svg").write_text(badge("github", "#fff", "Tests", *status))
    for suite, icon, icon_colour, label, colour in BADGES:
        (args.out / f"{suite}.svg").write_text(badge(icon, icon_colour, label, f"{counts[suite]:,}", colour))
    print(status[0], counts)


if __name__ == "__main__":
    main()
