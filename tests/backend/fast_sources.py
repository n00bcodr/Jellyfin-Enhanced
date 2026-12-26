"""Which C# files of the tests a run of selected tests needs: fast_build.py compiles only those, a few of more than 300.

C# finds a type or an extension method by a name that is written in the source. So a file needs the files that declare the names
in it, and those need others in turn. A word counts wherever it stands, in a comment too, and in every file that declares it: this
takes files that are not needed and leaves out none that is. What works without being named is always taken (UNNAMED).

A test that looks through the types of its own assembly would see only a part of them: then all files are compiled. The compiler
also gets every namespace of the tests, so that a name cannot mean anything else because the only file of a namespace is not there.

Tests are selected by their names in the last whole build and in the files that changed since. A changed file can also give names to
the tests of another one, which inherit methods or take their data from it: those are compiled too. What is not seen is a new row of
data that the plugin or a fixture makes, when only the row has the text that was asked for and other tests have it as well.
"""
import re
from collections import defaultdict

# Types that are not inside another one, whose name leads to it. They stand at the start of a line; a file without one there is always taken.
TYPE = re.compile(r'^(?:\[[^\n]*\][ \t]*)?(?:[a-z]+[ \t]+)*?(?:(?:class|struct|interface|enum|record(?:[ \t]+(?:class|struct))?)[ \t]+(\w+)|delegate[ \t][^\n;]*?(\w+)[ \t]*(?:<[\w \t,]*>)?[ \t]*\()', re.M)
EXTENDS = re.compile(r'\(\s*(?:\[[^\]\n]*\]\s*|(?:ref|in|scoped)\s+)*this\s+[\w(]')
METHOD = re.compile(r'(\w+)\s*(?:<[\w\s,]*>)?\s*$')
WORD = re.compile(r'\w+')
NAMESPACE = re.compile(r'^[ \t]*namespace[ \t]+([\w.]+)[ \t]*(;?)', re.M)
UNNAMED = re.compile(r'^[ \t]*(?:\[(?:assembly|module)[ \t]*:|global[ \t]+using\b|extension[ \t]*[(<])', re.M)
# Methods that the compiler calls for foreach, await, (a, b) = c, [a, b], fixed and from ... select.
UNWRITTEN = {'GetEnumerator', 'GetAsyncEnumerator', 'GetAwaiter', 'Deconstruct', 'Add', 'GetPinnableReference', 'Select', 'SelectMany', 'Where', 'Join',
             'GroupJoin', 'OrderBy', 'OrderByDescending', 'ThenBy', 'ThenByDescending', 'GroupBy', 'Cast'}
OWN_ASSEMBLY = re.compile(r'GetExecutingAssembly|GetCallingAssembly|GetEntryAssembly|GetType\(\)\s*\.\s*Assembly|typeof\(\s*([\w.]+?)\s*\)\s*\.\s*Assembly')
ITS_TYPES = re.compile(r'GetTypes|DefinedTypes|ExportedTypes|GetExportedTypes|GetType\(\s*["$@\w]')
# What can take the names of its tests from another file: their data, or the class before the colon
DATA, BASES = re.compile(r'(?:Member|Class)Data'), re.compile(r'\bclass[ \t]+\w+[^{;:]*:([^{;]*)')
# "The name 'X' ...", and "'T' does not contain a definition for 'X'"
MISSING = re.compile(r"error CS(?:0103|0246|0234): [^']*'(\w+)|error CS(?:1061|0117): '[^']*'[^']*'(\w+)'")


class Sources:
    def __init__(self, text, entry):
        """`text`: {name: content} of every C# file of the tests; `entry`: the files the program starts in."""
        self.text, self.homes, self.entry = text, defaultdict(set), set(entry)
        self.always = set(entry)
        for file, content in text.items():
            types = [a or b for a, b in TYPE.findall(content)]
            methods = [found[1] for m in EXTENDS.finditer(content) if (found := METHOD.search(content, max(0, m.start() - 300), m.start()))]
            for name in (*types, *methods, *(t.removesuffix('Attribute') for t in types)):  # [Slow] is a SlowAttribute
                self.homes[name].add(file)
            if not types or UNWRITTEN.intersection(methods) or 'CollectionDefinition' in content or 'ModuleInitializer' in content or UNNAMED.search(content) or any(not end for _, end in NAMESPACE.findall(content)):
                self.always.add(file)

    def namespaces(self):
        return ''.join(f'namespace {name} {{ }}\n' for name in sorted({name for content in self.text.values() for name, _ in NAMESPACE.findall(content)}))

    def files(self, classes, others):
        """What the classes with these full names and the `others` need, or None when only all files will do."""
        needed = self.always | self.named_by(others)
        for name in classes:
            needed |= self.homes.get(name.partition('+')[0].rpartition('.')[2], set())
        ahead = list(needed)
        while ahead:
            for word in set(WORD.findall(self.text[ahead.pop()])):
                new = self.homes.get(word, set()) - needed
                needed |= new
                ahead += new
        everything = sum(map(len, self.text.values()))
        if sum(len(self.text[f]) for f in needed) > everything / 4:  # then a whole build, which other checkouts can begin with
            return None
        own = [m for f in needed - self.entry for m in OWN_ASSEMBLY.finditer(self.text[f]) if not m[1] or m[1].rpartition('.')[2] in self.homes]
        if own and any(ITS_TYPES.search(self.text[f]) for f in needed - self.entry):
            return None
        return needed

    def named_by(self, changed):
        """These files, and the ones whose tests can have other names because of them."""
        users = ahead = set(changed)
        while ahead:
            names = [name for name, files in self.homes.items() if files & ahead]
            ahead = {f for f in self.text.keys() - users if any(name in self.text[f] for name in names)}
            users = users | ahead
        return set(changed) | {f for f in users if DATA.search(self.text[f]) or any(
            self.homes.get(word, set()) - {f} for bases in BASES.findall(self.text[f]) for word in WORD.findall(bases))}

    def lacks(self, log, needed):
        """Whether an error names something that a file that was left out seems to declare. If not, all files would not compile either."""
        missing = {a or b for a, b in MISSING.findall(log)}
        left_out = '\n'.join(content for file, content in self.text.items() if file not in needed) if missing else ''
        return any(re.search(rf'\b{name}\b', left_out) for name in missing)
