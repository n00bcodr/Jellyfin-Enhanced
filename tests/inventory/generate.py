#!/usr/bin/env python3
"""Inventory production surfaces for coverage review; this is not a behavioral test.

Extraction is deliberately conservative and lexical (not a C# parser). The output
keeps file paths but no line numbers, line counts or locale key counts, so ordinary
edits and translation updates leave it unchanged. It changes when any of these does:
- a production .cs/.js/.html/.css/.json file or locale file is added, removed or renamed;
- an HTTP route's verb, path or method name, or the attributes between the route and
  its method (such as [Authorize] policies);
- a Configuration property's name, type, initializer (default value) or constructor
  assignment;
- a scheduled task (any class implementing IScheduledTask) or its Key;
- a .json/.xml/.db/.sqlite storage literal in a .cs or .js file;
- a build target's selector, TargetFramework or JellyfinVersion in JellyfinEnhanced.csproj.
Run with --check in CI to detect an inventory needing regeneration. On pull requests,
--base names a checkout of the base branch, so drift the PR inherited from it (for
example a push to main that skipped regeneration) warns instead of failing.
"""
import argparse
import importlib.util
import json
import os
import re
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PRODUCTION = ROOT / 'Jellyfin.Plugin.JellyfinEnhanced'
OUTPUT = ROOT / 'tests/docs/production-inventory.json'


def production_files():
    """The plugin's files outside build output (obj/, bin/) and min/, whose directories are not entered."""
    for directory, names, files in os.walk(PRODUCTION):
        # min/ (canopy K1): generated minified twins of the js/ outputs listed here, read only by the served bundle.
        names[:] = [name for name in names if name not in ('obj', 'bin') and (name != 'min' or directory != str(PRODUCTION))]
        yield from (Path(directory, name) for name in files)


def inventory():
    project = ET.parse(PRODUCTION / 'JellyfinEnhanced.csproj')
    targets = []
    for group in project.findall('PropertyGroup'):
        selector = re.search(r"==\s*'([^']+)'", group.get('Condition', ''))
        if selector and group.findtext('TargetFramework'):
            targets.append({'selector': selector[1], 'framework': group.findtext('TargetFramework'),
                            'jellyfin_reference': group.findtext('JellyfinVersion')})
    result = {'schema_version': 2,
              'extraction': 'Lexical inventory only; entries do not imply behavioral coverage. Public property types/defaults and route attributes require semantic review.',
              'build_targets': targets,
              'files': [], 'routes': [], 'configuration_properties': [],
              'storage_references': [], 'scheduled_tasks': [], 'locales': []}
    # as_posix key: Path ordering is case-insensitive on Windows, so sort by string for identical output everywhere
    for relative, path in sorted((p.relative_to(ROOT).as_posix(), p) for p in production_files()):
        if path.suffix not in ('.cs', '.js', '.html', '.css', '.json') or not path.is_file():
            continue
        text = path.read_text(encoding='utf-8-sig')
        category = path.relative_to(PRODUCTION).parts[0]
        result['files'].append({'path': relative, 'category': category})
        # Routes come from any plugin .cs file, wherever it lives (Features/<F>/ today; Controllers/ before the restructure), that declares a
        # public class named *Controller: a partial without a base list and a class deriving from a shared base
        # (JeControllerBase) count too. A base class whose name does not end in Controller contributes nothing.
        controllers = [(declaration.start(), next(iter(re.findall(r'\[Route\("([^"\n]*)"\)\]', declaration[1])), 'JellyfinEnhanced'))
                       for declaration in re.finditer(r'((?:\[[^\n]+\]\s*)*)public\s+(?:sealed\s+|partial\s+)*class\s+\w+Controller\b', text)] if path.suffix == '.cs' and re.search(r'class\s+\w+Controller\b', text) else []
        if controllers:
            # Each action's template is relative to its controller's class-level [Route];
            # a controller without one falls back to JellyfinEnhanced. A bare [HttpPost] maps to the class route itself.
            for match in re.finditer(r'\[Http(Get|Post|Put|Delete|Patch|Head|Options)(?:\("([^"\n]*)"\))?\]', text):
                tail = text[match.end():]
                method = re.search(r'\bpublic\s+(?:async\s+)?[^\n]+?\s+(\w+)\s*\(', tail)
                attributes = tail[:method.start()] if method else ''
                prefix = next((route for start, route in reversed(controllers) if start < match.start()), 'JellyfinEnhanced')
                result['routes'].append({'verb': match[1].upper(), 'path': '/' + prefix.strip('/') + ('/' + match[2] if match[2] else ''),
                                         'method': method[1] if method else None, 'file': relative,
                                         'following_attributes': re.findall(r'\[([^\n]+)\]', attributes)})
        if category == 'Configuration' and path.suffix == '.cs':
            classes = list(re.finditer(r'\bclass\s+(\w+)', text))
            for match in re.finditer(r'\bpublic\s+([\w<>?,.\[\] ]+?)\s+(\w+)\s*\{\s*get\s*(?:;|=>[^;{}]+;)\s*(?:set|init)\s*(?:;|=>[^;{}]+;)\s*\}(?:\s*=\s*([^;]+);)?', text):
                preceding = [item for item in classes if item.start() < match.start()]
                constructor = re.search(r'^\s*' + re.escape(match[2]) + r'\s*=\s*([^;\n]+);', text, re.M)
                result['configuration_properties'].append({'class': preceding[-1][1] if preceding else None,
                    'name': match[2], 'type': match[1].strip(), 'initializer': match[3],
                    'constructor_assignment': constructor[1] if constructor else None,
                    'file': relative})
        if path.suffix in ('.cs', '.js'):
            # One entry per literal and file: repeating a known reference is not a new one.
            literals = sorted({match[1] for match in re.finditer(r'''["']([^"'\n]{1,180}\.(?:json|xml|db|sqlite))["']''', text)})
            result['storage_references'].extend({'literal': literal, 'file': relative} for literal in literals)
        # Any plugin class implementing IScheduledTask, wherever it lives (Features/Platform/Services/StartupService.cs too).
        if path.suffix == '.cs' and 'IScheduledTask' in text:
            for task in re.finditer(r'\bclass\s+(\w+)[^{;]*?:[^{;]*?\bIScheduledTask\b', text):
                result['scheduled_tasks'].append({'file': relative, 'class': task[1],
                    'key': next(iter(re.findall(r'\bKey\s*=>\s*"([^"]+)"', text)), None)})
        if 'js/locales/' in relative and path.suffix == '.json':
            json.loads(text)  # a malformed locale still fails generation
            result['locales'].append({'file': relative})
    result['counts'] = {key: len(value) for key, value in result.items() if isinstance(value, list)}
    return json.dumps(result, indent=2, ensure_ascii=False) + '\n'


def committed(root):
    """Return the inventory committed under root, or None when there is none."""
    path = root / OUTPUT.relative_to(ROOT)
    return path.read_text(encoding='utf-8') if path.exists() else None


def inherited_drift(generated, current, base_generated, base_current):
    """True when the staleness is the base branch's own: the base is stale and this
    checkout changes neither the generated inventory nor the committed file."""
    return base_generated != base_current and generated == base_generated and current == base_current


def base_inventory(base):
    """Generate the inventory of a base checkout with that checkout's own generator."""
    spec = importlib.util.spec_from_file_location('je_base_inventory', base / 'tests/inventory/generate.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.inventory()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Fail if committed inventory is stale')
    parser.add_argument('--base', type=Path, help='With --check: a checkout of the base branch whose own drift should only warn')
    args = parser.parse_args()
    generated = inventory()
    if args.check:
        current = committed(ROOT)
        if current != generated:
            base = args.base.resolve() if args.base else None
            if base and inherited_drift(generated, current, base_inventory(base), committed(base)):
                prefix = '::warning::' if os.environ.get('GITHUB_ACTIONS') else 'Warning: '
                print(f'{prefix}Inventory is stale on the base branch, not because of this change: '
                      'run python3 tests/inventory/generate.py there')
                return
            raise SystemExit('Inventory is stale: run python3 tests/inventory/generate.py')
        print('Production inventory is current (this does not assert behavioral coverage).')
    else:
        OUTPUT.parent.mkdir(parents=True, exist_ok=True)
        OUTPUT.write_text(generated, encoding='utf-8')
        print(f'Wrote {OUTPUT.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
