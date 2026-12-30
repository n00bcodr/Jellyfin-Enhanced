"""The build behind tests/backend/fast.py: never stale, and as little work as the change needs.

Every file the build can read is hashed on every run (contents, not timestamps). Then one of three things happens:

- nothing changed, and the output is the one the last build wrote: no build;
- only the contents of files on a recorded compiler command line changed, or C# files came or went: the plugin's packed
  assets are refreshed (scripts/pack-embedded.mjs, the project's own step) and the recorded command lines run again in the
  compiler server, with the C# files there are now. They are listed as MSBuild lists them, which the record shows: every
  C# file of the project, by name;
- anything else changed (a project, props or lock file, another file added or removed, the SDK, Node): a full MSBuild build,
  from which the command lines are recorded (Runner/fast-build.targets). When only test files were added, removed or
  edited, the plugin's outputs are kept: MSBuild makes the tests again, and the plugin cannot have changed.

A run of selected tests needs a few of the more than 300 test files, and compiling all of them is most of the work. So it
compiles only the test files that changed since the last whole build, those of the selected classes, and what they need
(fast_sources.py), into a folder of its own. The last whole build stays the one the record describes, except for the plugin,
which is always compiled whole. When it is not certain which files are needed, or they are a quarter of all, everything is
compiled.

The record of the last build is marked dirty before a build starts and written after it succeeded, with the inputs
hashed again: an interrupted or failed build, or an edit made while it ran, can never be taken for a current one, and
the build after it repeats every step. A compiler input outside the hashed set stops the run with an error, so the set
cannot silently fall behind the projects.

A checkout without a build of its own that would do begins with one that another checkout made: the last ones are kept in
the user's cache folder. The nearest is copied, with the paths that MSBuild wrote into it changed to this checkout's, and
from there on it is treated like a build made here: its record names the hash of every input, so what is different here is
compiled again, and only a build of the same inputs is taken as it is. It is never used where MSBuild would have to build
the plugin. The compiler is told a name for the checkout that is the same everywhere (/_/), so the assemblies do not depend
on the folder.

The packages' assemblies (Moq, Jellyfin ...) are also compiled ahead of time (crossgen2: ReadyToRun), so that every test
process does not compile the same methods again. A precompiled assembly contains its own IL and only code of its own
methods; its name is the hash of the assembly. The same goes for .NET itself: the test processes run on a copy of the
installed runtime that is compiled for this machine's processor (a tenth of the CPU time). Nothing of the project is in
either, so the user's cache folder has them once for every checkout. A run of the whole suite makes what is missing; runs
of selected tests use what exists and never wait for it. Our own two assemblies are not compiled ahead: they are new with
nearly every commit (the plugin contains the client), and that cost more than the test processes then saved.

The build has its own output (artifacts/backend-fast) and skips what other steps of a full run own: the check that the
generated client is current (`npm run client:check`), analyzer and nullable warnings (gate B) and the commit id in the assembly.
"""
import contextlib
import fcntl
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fast_sources import Sources

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'artifacts/backend-fast'
BIN = OUT / 'bin/JE.Tests/release'
RUN = OUT / 'run'  # what the test processes load: BIN, with precompiled copies where there are any
PART = OUT / 'part'  # the tests' assembly with some of its files
RUNTIMES = Path(os.environ.get('XDG_CACHE_HOME') or Path.home() / '.cache') / 'je-backend-tests'  # copies of .NET, by content
PACKAGES = RUNTIMES / 'packages'  # the precompiled copies of the packages' assemblies
ROOM = 1 << 30  # what has to be free on the disk before more copies are made (.NET takes 100-250 MB, the packages 50)
BUILDS = RUNTIMES / 'builds'  # finished builds, by their inputs, for other checkouts to begin with
KEPT, KEPT_ROOM = 24, 10 << 30  # so many, and none when less is free on the disk
STATE = OUT / 'state.json'
PLUGIN, TESTS = 'Jellyfin.Plugin.JellyfinEnhanced', 'tests/backend'
# project directory -> (artifacts folder, assembly)
PROJECTS = {PLUGIN: ('JellyfinEnhanced', 'Jellyfin.Plugin.JellyfinEnhanced'), TESTS: ('JE.Tests', 'JE.Tests')}
TREES = [PLUGIN, TESTS, 'tests/fixtures', 'images/mdblist-logos']
FILES = ['scripts/pack-embedded.mjs', 'scripts/old-scripts.mjs']
# Files MSBuild, NuGet and the compiler look for in a project's folder and every folder above it.
AMBIENT = {'directory.build.props', 'directory.build.targets', 'directory.build.rsp', 'directory.packages.props', 'directory.solution.props',
           'msbuild.rsp', 'nuget.config', 'global.json', '.editorconfig', '.globalconfig', 'packages.config'}
STRUCTURE = re.compile(r'(\.(csproj|props|targets|rsp|config|globalconfig|editorconfig|ruleset)|\.lock\.json|/global\.json|/(pack-embedded|old-scripts)\.mjs|/fast_(build|sources)\.py)$', re.I)
PROPERTIES = ['-c', 'Release', '-p:JellyfinTarget=jf12', f'--artifacts-path={OUT}', '-p:RestoreLockedMode=true',
              f'-p:CustomAfterMicrosoftCommonTargets={ROOT / TESTS / "Runner/fast-build.targets"}',
              '-p:_JEClientPluginDirectory=checked-by-client-check', '-p:ProvideCommandLineArgs=true', '-p:RunAnalyzers=false', '-p:EnableSourceLink=false',
              '-p:EnableSourceControlManagerQueries=false', '-p:IncludeSourceRevisionInInformationalVersion=false', f'-p:PathMap={str(ROOT).replace("=", "==")}/=/_/']
# A compiler server of our own, so that nobody else's build stops it, keeps it busy or decides its settings. It exits
# after ten idle minutes, so the first compiles count as much as the later ones. One, two and eight compiles of the tests
# after its start took 4.5, 3.2 and 1.4 s when the runtime profiled the compiler and one thread collected its garbage, and
# take 2.3, 1.0 and 0.85 s with these, for a third more memory (1.1 GB). The runtime reads the numbers as hexadecimal.
SERVER_RUNTIME = {'DOTNET_TieredPGO': '0', 'DOTNET_TC_CallCountingDelayMs': '0', 'DOTNET_gcServer': '1', 'DOTNET_GCHeapCount': '4',
                  'DOTNET_GCgen0size': '4000000', 'DOTNET_gcConcurrent': '0', 'DOTNET_PROCESSOR_COUNT': '8'}
# The settings are in the name: a server that another version of this file started has other ones.
SERVER = f'je-backend-fast-{os.getuid()}-{hashlib.sha256(json.dumps(SERVER_RUNTIME).encode()).hexdigest()[:8]}'
PROPERTIES.append(f'-p:SharedCompilationId={SERVER}')


class BuildError(Exception):
    pass


def environment():
    """MSBuild turns every environment variable into a property, so the build sees only these. By the JE_ ones a full run finds
    what it has to stop (runner/all/processes.mjs)."""
    keep = ('PATH', 'HOME', 'USER', 'TMPDIR', 'DOTNET_ROOT', 'DOTNET_CLI_HOME', 'NUGET_PACKAGES', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
            'http_proxy', 'https_proxy', 'no_proxy', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'JE_TEST_RUN', 'JE_TEST_SUITE')
    return {k: os.environ[k] for k in keep if k in os.environ} | SERVER_RUNTIME | {'LANG': 'C.UTF-8', 'DOTNET_CLI_TELEMETRY_OPTOUT': '1', 'DOTNET_NOLOGO': '1'}


def stamp(path):
    s = os.stat(path)
    return f'{s.st_size}:{s.st_mtime_ns}'


def toolchain():
    """What builds and runs the tests. Installed files are identified by size and time; they are not edited in place."""
    out = {'properties': ' '.join(PROPERTIES).replace(str(ROOT), '/_')}
    out |= {k: v for k, v in environment().items() if k in ('DOTNET_ROOT', 'NUGET_PACKAGES')}
    for tool in ('dotnet', 'node'):
        found = shutil.which(tool)
        if not found:
            raise BuildError(f'{tool} is not on PATH')
        real = os.path.realpath(found)
        out[real] = stamp(real)
        if tool == 'dotnet':
            home = Path(real).parent
            for pattern in ('sdk/*/.version', 'sdk/*/Roslyn/bincore/csc.dll', 'shared/*/*/*.deps.json', 'host/fxr/*/*'):
                out |= {str(p): stamp(p) for p in home.glob(pattern)}
    return out


def input_files():
    files = [ROOT / f for f in FILES]
    for tree in TREES:
        for folder, dirs, names in os.walk(ROOT / tree):
            if folder == str(ROOT / tree):
                dirs[:] = [d for d in dirs if d not in ('bin', 'obj')]
            if '__pycache__' in dirs:
                dirs.remove('__pycache__')
            files += [Path(folder, n) for n in names]
    for folder in {p for project in PROJECTS for p in (ROOT / project).parents}:
        files += [folder / n for n in os.listdir(folder) if n.lower() in AMBIENT]
    config = Path.home() / '.nuget/NuGet'
    files += [p for p in config.rglob('*') if p.is_file()] if config.is_dir() else []
    return files


def named(path):
    """A file of the checkout by its path in it, any other by its whole path."""
    path = str(path)
    return path[len(str(ROOT)) + 1:] if path.startswith(f'{ROOT}/') else path


def snapshot():
    files = input_files()
    with ThreadPoolExecutor(8) as pool:
        hashes = pool.map(file_hash, files, chunksize=32)
    return {named(f): h for f, h in zip(files, hashes)} | toolchain()


def file_hash(path):
    with open(path, 'rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def output_stamp(root=BIN):
    """The build output as it is on disk: our two assemblies by content, everything else by size and time."""
    out = {}
    for folder, _, names in os.walk(root):
        for n in names:
            p = os.path.join(folder, n)
            rel = os.path.relpath(p, root)
            out[rel] = file_hash(p) if rel in [f'{a}.dll' for _, a in PROJECTS.values()] else stamp(p)
    return out


class Compile:
    """The recorded compiler command line of one project."""

    def __init__(self, project):
        self.project = project
        self.folder, self.assembly = PROJECTS[project]
        self.obj = OUT / 'obj' / self.folder / 'release'
        self.rsp = self.obj / 'je-compile.rsp'
        self.args = self.rsp.read_text(encoding='utf-8').splitlines()
        self.csc = (self.obj / 'je-compile.tool').read_text().strip()

    def path(self, text):
        return os.path.normpath(os.path.join(ROOT / self.project, text.strip('"')))

    def inputs(self):
        for a in self.args:
            if not a.startswith('/') or os.path.exists(a):
                yield self.path(a)
                continue
            option, _, value = a.partition(':')
            if option in ('/reference', '/analyzer', '/additionalfile', '/analyzerconfig', '/keyfile', '/ruleset', '/win32icon', '/win32manifest', '/link', '/addmodule', '/sourcelink'):
                yield self.path(value)
            elif option in ('/resource', '/linkresource'):
                yield self.path(re.match(r'"[^"]*"|[^,]*', value).group())

    def sources(self):
        """Where the C# files of the project are on it: (from, to)."""
        own = [i for i, a in enumerate(self.args) if not a.startswith('/')]
        return (own[0], own[-1] + 1) if own else (0, 0)

    def list(self, files):
        start, end = self.sources()
        if self.args[start:end] != files:
            self.args[start:end] = files
            self.rsp.write_text(''.join(f'{a}\n' for a in self.args), encoding='utf-8')

    def some(self, files):
        """The command line that compiles only these C# files and the ones the build made, into PART."""
        start, end = self.sources()
        args = [*self.args[:start], *files, *self.args[end:]]
        self.args = [f'/out:{PART}/{self.assembly}.dll' if a.startswith('/out:') else a for a in args if not a.startswith('/refout:')]
        self.obj, self.rsp = PART, PART / self.rsp.name
        self.rsp.write_text(''.join(f'{a}\n' for a in self.args), encoding='utf-8')
        return self

    def run(self):
        return subprocess.Popen(['dotnet', 'exec', self.csc, f'/shared:{SERVER}', f'@{self.rsp}'], cwd=ROOT / self.project, env=environment(),
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)


ENTRY = 'Runner/FastHost.cs'  # what a test process starts with
# A C# file MSBuild compiles because it is there: not one in a hidden folder, or with a name it would have to quote.
SOURCE = re.compile(rf'({"|".join(map(re.escape, PROJECTS))})/((?:\w[\w.-]*/)*\w[\w.-]*\.cs)', re.A)


def sources(project, inputs):
    """The C# files of a project as MSBuild lists them."""
    return sorted((found[2] for k in inputs if (found := SOURCE.fullmatch(k)) and found[1] == project), key=str.upper)


def lists_every_source(inputs):
    """The command lines hold all C# files there are, and no project file says otherwise: the same will be true with one more or less."""
    return all((c := Compile(p)).args[slice(*c.sources())] == sources(p, inputs) for p in PROJECTS) and not any(
        re.search(r'<Compile\s', Path(ROOT, k).read_text(encoding='utf-8-sig')) for k in inputs if k.endswith(('.csproj', '.props', '.targets')))


def packed_assets():
    """The files the packing reads. The old copy of a script is made of its minified twin (scripts/old-scripts.mjs), the loader's of its own file."""
    listing = OUT / 'obj/JellyfinEnhanced/release/je-packed/files.txt'
    paths = [line.strip().replace('\\', '/') for line in listing.read_text().splitlines() if line.strip()]
    return {os.path.join(PLUGIN, path if not path.startswith('old/') or (ROOT / PLUGIN / path).exists() else 'min/' + path[4:]) for path in paths}


def compile_inputs(inputs):
    """{project: hashed files on its command line} plus the stamps of referenced package files; refuses an unhashed input."""
    owned, external = {}, {}
    trusted = [str(OUT / 'obj') + os.sep]
    for project in PROJECTS:
        owned[project] = []
        for path in Compile(project).inputs():
            rel = named(path)
            if rel in inputs:
                owned[project].append(rel)
            elif path.startswith(trusted[0]):
                pass  # made by the build itself, from hashed inputs
            elif path.startswith(str(ROOT) + os.sep):
                raise BuildError(f'{project} compiles {rel}, which fast_build.py does not hash: add it to TREES or FILES')
            else:
                external[path] = stamp(path)
    missing = packed_assets() - inputs.keys()
    if missing:
        raise BuildError(f'packed into the plugin but not hashed by fast_build.py: {sorted(missing)[:5]}')
    return owned, external


def run_checked(command, what, **kwargs):
    done = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=environment(), **kwargs)
    if done.returncode:
        raise BuildError(f'{what} failed (exit {done.returncode}):\n{brief(done.stdout)}')


def brief(log):
    """The errors of a build log, each once; the whole log when it names none."""
    errors = list(dict.fromkeys(re.sub(r' \[[^\]]*\.csproj[^\]]*\]$', '', line.strip()) for line in log.splitlines() if re.search(r'\berror\b', line)))
    return '\n'.join(errors[:40]) if errors else log


def full_build(projects=tuple(PROJECTS)):
    """MSBuild, with the compilation of these projects forced."""
    for folder, assembly in (PROJECTS[p] for p in projects):
        # MSBuild compares timestamps; without its outputs it has to compile, whatever the times say.
        for stale in (OUT / 'obj' / folder / 'release').glob('**/*.dll'):
            stale.unlink()
        for record in (OUT / 'obj' / folder / 'release').glob('je-compile.*'):
            record.unlink()
        for copied in (OUT / 'bin').glob(f'*/release/{assembly}.*'):
            copied.unlink()
    restored = [] if PLUGIN in projects else ['--no-restore']  # what a restore reads did not change either
    run_checked(['dotnet', 'build', TESTS + '/JE.Tests.csproj', *restored, *PROPERTIES, '-tl:off', '-clp:NoSummary;ErrorsOnly'], 'The build', cwd=ROOT)


def quick_build(changed, owned, dirty, tests=True):
    """Recompile the projects whose command line reads a changed file. The tests also recompile when the plugin's
    reference assembly changed, which is when MSBuild would do it. Without `tests` they do not, and the answer is whether they have to."""
    repack = bool(packed_assets() & changed) or 'pack' in dirty
    if repack:
        obj = OUT / 'obj/JellyfinEnhanced/release/je-packed'
        if 'pack' in dirty:
            (obj / 'packed/index.json').unlink(missing_ok=True)  # it may not describe what an interrupted run left
        run_checked(['node', str(ROOT / 'scripts/pack-embedded.mjs'), str(ROOT / PLUGIN), f'{obj}/packed', f'{obj}/files.txt'], 'Packing the client assets')
    needed = {p for p in PROJECTS if changed & set(owned[p]) or {'compile', p} & set(dirty)}
    if repack:
        needed.add(PLUGIN)
    outdated = TESTS in needed
    if not tests:
        needed.discard(TESTS)
    running = {p: (c := Compile(p), c.run()) for p in needed}
    failures = []

    def finish(project):
        c, process = running[project]
        log = process.communicate()[0]
        if process.returncode:
            failures.append(f'{project} does not compile:\n{brief(log)}')
        return c

    if PLUGIN in needed:
        c = finish(PLUGIN)
        made, used = c.obj / f'refint/{c.assembly}.dll', c.obj / f'ref/{c.assembly}.dll'
        if not failures and made.read_bytes() != used.read_bytes():
            if TESTS in needed:
                running[TESTS][1].communicate()  # compiled against the old plugin
            shutil.copy2(made, used)
            outdated = True
            if tests:
                needed.add(TESTS)
                running[TESTS] = (t := Compile(TESTS), t.run())
        if not failures:
            copy_output(c, OUT / 'bin/JellyfinEnhanced/release')
    if TESTS in needed:
        finish(TESTS)
    if failures:
        raise BuildError('\n'.join(failures))
    for p in needed:
        copy_output(running[p][0], BIN)
    return outdated


def copy_output(compiled, folder):
    for name in (f'{compiled.assembly}.dll', f'{compiled.assembly}.pdb'):
        shutil.copy2(compiled.obj / name, folder / name)


def installed():
    """(folder of the installed .NET, the two frameworks in it that the tests run on)"""
    home = Path(os.path.realpath(shutil.which('dotnet'))).parent
    return home, [max(home.glob(f'shared/{name}/10.*'), key=lambda p: [int(n) for n in re.findall(r'\d+', p.name)])
                  for name in ('Microsoft.NETCore.App', 'Microsoft.AspNetCore.App')]


def compile_ahead(jobs, options):
    """crossgen2 for every (assembly, target), the largest first; a target exists only when it is complete."""
    tool = Path((OUT / 'obj/JE.Tests/release/je-compile.crossgen').read_text().strip()) / 'crossgen2'
    command = [str(tool)] if tool.is_file() else ['dotnet', 'exec', f'{tool}.dll']

    def compile_one(job):
        dll, target = job
        temporary = target.with_suffix('.tmp')
        done = subprocess.run([*command, str(dll), f'-o:{temporary}', '-O', *options], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=environment())
        if done.returncode:
            raise BuildError(f'Precompiling {dll.name} failed (exit {done.returncode}):\n{brief(done.stdout)}')
        os.replace(temporary, target)

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(compile_one, sorted(jobs, key=lambda job: -job[0].stat().st_size)))


def runtime(say, build):
    """The `dotnet` the test processes run on: a copy of the installed one, compiled for this processor. Without a copy,
    and when none may be made now, the installed one."""
    home, frameworks = installed()
    files = [home / 'dotnet', *(p for folder in (home / 'host/fxr', *frameworks) for p in sorted(folder.rglob('*')) if p.is_file())]
    record = OUT / 'obj/JE.Tests/release/je-compile.crossgen'
    options = ['--instruction-set', 'native', '--inputbubble', *(f'{option}:{folder}/*.dll' for option in ('-r', '--inputbubbleref') for folder in frameworks)]
    processor = re.search(r'^flags.*', Path('/proc/cpuinfo').read_text(), re.M)
    key = [record.read_text(), *options, processor and processor.group(), *(f'{p} {stamp(p)}' for p in files)]
    copy = RUNTIMES / hashlib.sha256('\n'.join(map(str, key)).encode()).hexdigest()[:32]
    try:
        if build and not copy.exists():
            RUNTIMES.mkdir(parents=True, exist_ok=True)
            with open(RUNTIMES / 'lock', 'w') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)  # another checkout may be making it
                if not copy.exists():
                    if shutil.disk_usage(RUNTIMES).free < ROOM:
                        raise OSError(f'the disk of {RUNTIMES} is nearly full')
                    say('precompiling .NET (once per .NET version)')
                    make_runtime(copy, home, files, frameworks, options)
        os.utime(copy)
    except OSError as error:
        if build:
            say(f'running on the installed .NET, which is slower: {error}')
        return 'dotnet'
    return str(copy / 'dotnet')


def make_runtime(copy, home, files, frameworks, options):
    temporary = copy.with_suffix('.tmp')
    shutil.rmtree(temporary, ignore_errors=True)
    for file in files:
        target = temporary / file.relative_to(home)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(file, target)
    compile_ahead([(dll, temporary / dll.relative_to(home)) for folder in frameworks for dll in folder.glob('*.dll')], options)
    os.replace(temporary, copy)
    # Copies of versions that nothing has run on for a week.
    for old in RUNTIMES.iterdir():
        if old.is_dir() and old not in (PACKAGES, BUILDS) and time.time() - old.stat().st_mtime > 7 * 24 * 3600:
            shutil.rmtree(old, ignore_errors=True)


def ahead():
    """{assembly of a package that a test process can load: its precompiled copy, named by its content and the runtime it is compiled for}"""
    runtime = (OUT / 'obj/JE.Tests/release/je-compile.crossgen').read_text()
    ours = [assembly for _, assembly in PROJECTS.values()]
    return {dll: PACKAGES / f'{dll.stem}.{hashlib.sha256(f"{file_hash(dll)} {runtime}".encode()).hexdigest()[:32]}.dll' for dll in BIN.glob('*.dll')
            if dll.stem not in ours and not re.match(r'testhost|Microsoft\.TestPlatform|Microsoft\.VisualStudio|xunit\.(runner|abstractions)', dll.name)}


def precompile(say):
    """Make the precompiled copies that are missing."""
    try:
        PACKAGES.mkdir(parents=True, exist_ok=True)
        with open(RUNTIMES / 'lock', 'w') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)  # another checkout may be making the same ones
            copies = ahead()
            missing = [(dll, copy) for dll, copy in copies.items() if not copy.exists()]
            if missing:
                if not os.access(PACKAGES, os.W_OK) or shutil.disk_usage(PACKAGES).free < ROOM:
                    raise OSError(f'{PACKAGES} cannot be written, or its disk is nearly full')
                say(f'precompiling {len(missing)} assemblies of packages (once per version)')
                compile_ahead(missing, [f'-r:{folder}/*.dll' for folder in (*installed()[1], BIN)])
            # Those that no checkout runs on any more: RUN has a hard link to each one it uses, and compose() is about to make ours.
            for old in set(PACKAGES.iterdir()) - set(copies.values()):
                if old.stat().st_nlink == 1 and time.time() - old.stat().st_ctime > 7 * 24 * 3600:
                    old.unlink()
    except OSError as error:
        if not all(copy.exists() for copy in ahead().values()):  # those that are there can be used all the same
            say(f'running on the packages as they are, which is slower: {error}')


def compose(part=None):
    """RUN = hard links to BIN and, where they exist, to the precompiled copies; with `part`, to the tests' assembly in PART."""
    shutil.rmtree(RUN, ignore_errors=True)
    shutil.copytree(BIN, RUN, copy_function=os.link)
    for made in PART.glob('JE.Tests.[dp]*') if part else ():
        (RUN / made.name).unlink()
        os.link(made, RUN / made.name)
    copies = ahead()
    ready = {dll: copy for dll, copy in copies.items() if copy.exists()}
    for dll, copy in ready.items():
        (RUN / dll.name).unlink()
        try:
            os.link(copy, RUN / dll.name)
        except OSError:  # the cache folder is on another disk, where only the time says that a copy is in use
            shutil.copy2(copy, RUN / dll.name)
            with contextlib.suppress(OSError):  # or it is somebody else's
                os.utime(copy)
    return {'native': len(ready) == len(copies), 'run': output_stamp(RUN), 'part': part}


def list_tests(folder=BIN):
    done = subprocess.run(['dotnet', 'exec', str(folder / 'JE.Tests.dll'), 'list'], capture_output=True, text=True, cwd=ROOT)
    if done.returncode or not done.stdout:
        raise BuildError(f'Test discovery failed (exit {done.returncode}):\n{done.stderr or done.stdout}')
    return [json.loads(line) for line in done.stdout.splitlines()]


def difference(old, new):
    return {k for k in old.keys() | new.keys() if old.get(k) != new.get(k)}


COMPILE_TESTS, COMPILE, BUILD_TESTS, BUILD = 1, 2, 3, 4


def work(build, new):
    """What makes the build of the new inputs from this one: nothing (0), the compiler, or MSBuild."""
    old = build['inputs']
    changed = difference(old, new)
    tests = all(k.startswith('tests/') and not STRUCTURE.search('/' + k) for k in changed)
    if not any(os.path.isabs(k) or k == 'properties' or STRUCTURE.search('/' + k) or (k not in old or k not in new) and not (build['listed'] and SOURCE.fullmatch(k)) for k in changed):
        return 0 if not changed and not build.get('dirty') else COMPILE_TESTS if tests else COMPILE
    return BUILD_TESTS if tests else BUILD


def keep(inputs, again):
    """Keep this build for other checkouts, with those that were used last."""
    state = load_state()
    kept = BUILDS / hashlib.sha256(json.dumps([inputs, state.get('dirty')], sort_keys=True).encode()).hexdigest()[:32]
    temporary = BUILDS / f'{kept.name}.{os.getpid()}.tmp'
    try:
        if again:
            put_aside(kept)
        if not kept.exists():
            temporary.mkdir(parents=True)
            if shutil.disk_usage(temporary).free < KEPT_ROOM:
                raise OSError('little room')
            copy_tree([OUT / 'bin', OUT / 'obj'], temporary)
            link_what_is_the_same(temporary, sorted((p for p in BUILDS.iterdir() if not p.suffix), key=lambda p: p.stat().st_mtime)[-1:])
            (temporary / 'inputs.json').write_text(json.dumps({k: state.get(k) for k in ('inputs', 'listed', 'dirty')}))
            (temporary / 'state.json').write_text(json.dumps(state))
            os.rename(temporary, kept)
        os.utime(kept)
        with using_kept_builds(fcntl.LOCK_EX | fcntl.LOCK_NB):  # when somebody copies one now, the next build does this
            now = time.time()
            for n, old in enumerate(sorted(BUILDS.iterdir(), key=lambda p: -p.stat().st_mtime)):
                if n >= KEPT or old.suffix == '.old' or old.suffix and now - old.stat().st_mtime > 3600:
                    shutil.rmtree(put_aside(old), ignore_errors=True)  # so nobody finds half of it when this run is stopped here
    except OSError:  # little room, or another checkout keeps the same one or takes an old one away at this moment
        shutil.rmtree(temporary, ignore_errors=True)


@contextlib.contextmanager
def using_kept_builds(how):
    """One is only taken away while nobody copies any: `cp` does not notice every file that goes before its turn."""
    lock = os.open(RUNTIMES / 'builds.lock', os.O_RDONLY | os.O_CREAT, 0o666)
    try:
        fcntl.flock(lock, how)
        yield
    finally:
        os.close(lock)


def put_aside(kept):
    """No checkout begins with this one any more; keep() takes it away. Returns where it is."""
    aside = kept.with_suffix(f'.{time.time_ns()}.old')
    with contextlib.suppress(OSError):
        os.rename(kept, aside)
    return aside


def link_what_is_the_same(build, others):
    """The packages' files, 150 of its 240 MB, are on the disk once: nothing writes into a kept build."""
    for other in others:
        for file in (build / 'bin').rglob('*'):
            same = other / file.relative_to(build)
            if file.is_file() and same.is_file() and stamp(same) == stamp(file):
                file.unlink()
                os.link(same, file)


def copy_tree(sources, target):
    """With times; where the file system can, a copy shares the bytes of its source until one of them changes."""
    done = subprocess.run(['cp', '-a', '--reflink=auto', *map(str, sources), str(target)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    if done.returncode:
        raise OSError(done.stderr)


def begin_with_a_kept_build(inputs, most):
    """Put the kept build that is nearest to these inputs in the place of ours, if it is nearer than `most`. Returns its state, or
    None: then ours is as it was."""
    near, plain = [], re.fullmatch(r'[\w./+@-]+', str(ROOT))  # another folder has to be quoted on the command lines
    for kept in BUILDS.iterdir() if plain and os.access(BUILDS, os.R_OK) else []:
        try:
            build = json.loads((kept / 'inputs.json').read_text()) if not kept.suffix else None
        except (OSError, ValueError):  # taken away at this moment
            build = None
        if build:
            near.append((work(build, inputs), len(difference(build['inputs'], inputs)), str(kept)))
    if not near or min(near)[0] >= most:
        return None
    kept, copy = Path(min(near)[2]), OUT / 'taken'
    try:
        shutil.rmtree(copy, ignore_errors=True)
        copy.mkdir()
        with using_kept_builds(fcntl.LOCK_SH):
            copy_tree([kept / 'bin', kept / 'obj'], copy)
            state = json.loads((kept / 'state.json').read_text())
        whole = state['outputs'] == output_stamp(copy / BIN.relative_to(OUT)) and plugin_object(state, copy)
        if not (whole and external_unchanged(state) and move(state['root'], copy / 'obj')):
            put_aside(kept)
            return None
        STATE.unlink(missing_ok=True)
        for folder in ('bin', 'obj', 'run'):
            shutil.rmtree(OUT / folder, ignore_errors=True)
        for folder in ('bin', 'obj'):
            os.rename(copy / folder, OUT / folder)
        state['root'] = str(ROOT)
        write_state(state)
        with contextlib.suppress(OSError):  # a folder that is only to read
            os.utime(kept)
        return state
    except (OSError, ValueError):
        return None
    finally:
        shutil.rmtree(copy, ignore_errors=True)


def move(old, made):
    """Change the folder of the checkout that made this build to ours in what it `made`, where MSBuild wrote it down. False if it is also where it
    cannot be changed. All of it is then as new as this moment: MSBuild compares the times of its outputs with those of
    the sources, which are the same as those that were built or are compiled again by us."""
    pattern = re.compile(rb'(?<![\w.-])' + re.escape(old.encode()) + rb'(?![\w.-])')
    now = time.time_ns()
    for folder, inner, names in os.walk(made):
        inner[:] = [d for d in inner if d != 'je-packed']  # the client's files: they have an index of their own, with hashes
        for path in (Path(folder, n) for n in names):
            if path.name.endswith('.AssemblyReference.cache'):  # a list MSBuild makes anew when it is not there
                path.unlink()
                continue
            data = path.read_bytes()
            if old.encode() in data and pattern.search(data):
                if b'\0' in data:
                    return False
                path.write_bytes(pattern.sub(lambda _: str(ROOT).encode(), data))
            os.utime(path, ns=(now, now))
    return True


def ensure(rebuild=False, say=lambda text: None, whole=True, patterns=()):
    """Bring the output up to date, with the packages precompiled for the whole suite. Returns (tests, lock, how): hold the lock
    while the output is in use. With `patterns` (texts in the names of the tests that will run) other tests may be missing."""
    OUT.mkdir(parents=True, exist_ok=True)
    lock = open(OUT / 'lock', 'w')
    try:
        return ensure_locked(lock, rebuild, say, whole, patterns)
    except BaseException:
        lock.close()
        raise


def ensure_locked(lock, rebuild, say, whole, patterns):
    fcntl.flock(lock, fcntl.LOCK_SH)
    state = load_state()
    inputs = snapshot()
    if not rebuild and current(state, inputs, whole):
        return state['tests'], lock, 'current'
    if not rebuild and same_part(state, inputs, patterns):
        return state['part']['tests'], lock, 'current'
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        say('waiting for another run in this checkout')
        fcntl.flock(lock, fcntl.LOCK_EX)
    how = None
    for _ in range(5):
        state = load_state()  # another run may have built meanwhile
        if not rebuild and built(state, inputs):
            break
        needed = BUILD if rebuild or not reusable(state) else work(state, inputs)
        if not rebuild and needed > COMPILE_TESTS and (kept := begin_with_a_kept_build(inputs, needed)):
            state, needed, how = kept, work(kept, inputs), 'taken from another checkout'
            if built(state, inputs):
                break
        elif not STATE.exists():  # ours went, and the other one did not come
            state, needed = {}, BUILD
        if patterns and not rebuild and needed <= COMPILE:
            some = build_some(state, inputs, patterns, say)
            if some:
                fcntl.flock(lock, fcntl.LOCK_SH)
                if load_state().get('part') != some or load_state()['run'] != output_stamp(RUN):  # converting the lock lets another build in
                    return ensure_locked(lock, False, say, whole, patterns)
                return some['tests'], lock, 'current' if state.get('part') == some else f'{len(some["files"])} test files compiled'
            after, state = snapshot(), load_state()
            if after != inputs:
                say('a source changed during the build: building again')
                inputs = after
                continue
            if built(state, inputs):
                how = 'compiled'
                break
        changed = difference(state.get('inputs', {}), inputs)
        dirty = state.get('dirty', [])
        if needed <= COMPILE and 'tests' not in dirty:
            how = 'compiled'
            stages = {'compile'} | ({'pack'} if 'pack' in dirty or packed_assets() & changed else set())
            write_state(state | {'dirty': sorted(stages)})
            files = ', '.join([*sorted(changed)[:3], *['...'][:len(changed) > 3]])
            say(f'compiling ({len(changed)} changed: {files})' if changed else
                'compiling all test files' if dirty == [TESTS] else 'compiling again after a build that did not finish')
            quick_build(changed, owned_now(state, inputs), dirty)
        elif needed not in (COMPILE, BUILD) and set(dirty) <= {'tests', TESTS}:
            how = 'tests built'
            write_state(state | {'dirty': ['tests']})
            say('building the tests')
            try:
                full_build([TESTS])
            except BuildError:  # the plugin's outputs are still good: the next build starts here again
                write_state(load_state() | {'outputs': output_stamp()})
                raise
        else:
            how = 'built'
            STATE.unlink(missing_ok=True)
            say('building')
            full_build()
        rebuild = False
        owned, external = compile_inputs(inputs)
        after = snapshot()
        if after == inputs:
            tests = list_tests()
            write_state({'root': str(ROOT), 'inputs': inputs, 'owned': owned, 'external': external, 'outputs': output_stamp(), 'tests': tests, 'listed': lists_every_source(inputs)})
            keep(inputs, how == 'built')
        else:
            say('a source changed during the build: building again')
            inputs = after
            if how != 'built':  # still dirty: every step runs again, on the output as this build left it
                write_state(load_state() | {'outputs': output_stamp()})
    else:
        raise BuildError('The sources kept changing during the build.')
    if not current(state := load_state(), inputs, whole):
        if whole:
            precompile(say)
        write_state(state | compose() | ({'native': True} if whole else {}))  # what could not be made is not tried again at every run
    fcntl.flock(lock, fcntl.LOCK_SH)
    if not current(load_state(), inputs, whole):  # converting the lock lets another build in
        return ensure_locked(lock, False, say, whole, patterns)
    return load_state()['tests'], lock, how or 'precompiled'


def owned_now(state, inputs):
    """What the two command lines read, with the C# files on them that there are now, and what they read at the last build."""
    if not state['listed']:
        return state['owned']
    for project in PROJECTS:
        Compile(project).list(sources(project, inputs))
    now = compile_inputs(inputs)[0]
    return {p: state['owned'][p] + now[p] for p in PROJECTS}


def build_some(state, inputs, patterns, say):
    """Compile the plugin, if it changed, and the test files that the tests with one of these texts in their names need. Returns what
    is then in RUN, or None when everything has to be compiled, or is."""
    dirty = set(state.get('dirty', []))
    if not state['listed'] or not dirty <= {'pack', *PROJECTS}:
        return None
    changed = difference(state['inputs'], inputs)
    of_tests = {k for k in changed if k.startswith('tests/')}
    if changed - of_tests or dirty - {TESTS}:
        write_state(state | {'dirty': sorted({*dirty, *PROJECTS} | ({'pack'} if packed_assets() & changed else set()))})
        say(f'compiling the plugin ({len(changed - of_tests)} changed)')
        owned = owned_now(state, inputs)
        outdated = quick_build(changed - of_tests, owned, sorted(dirty), tests=False)
        if snapshot() != inputs:  # still dirty
            write_state(load_state() | {'outputs': output_stamp()})
            return None
        made = {k: v for k, v in inputs.items() if not k.startswith('tests/')} | {k: v for k, v in state['inputs'].items() if k.startswith('tests/')}
        # With the files the plugin was made from just now: one of them that goes later has to make it anew.
        state = state | {'inputs': made, 'outputs': output_stamp(), 'dirty': [TESTS] if outdated else [], 'owned': state['owned'] | {PLUGIN: sorted(set(owned[PLUGIN]) & inputs.keys())}}
        if not outdated:
            state |= {'tests': list_tests()}  # a name can come from the plugin
        write_state(state)
        keep(made, False)
    if not of_tests & set(owned_now(state, inputs)[TESTS]) and not state.get('dirty'):
        return None  # the compiler has nothing to do for the tests
    text = {f: (ROOT / TESTS / f).read_text(encoding='utf-8-sig') for f in sources(TESTS, inputs)}
    of_tests = {found[2] for k in of_tests if (found := SOURCE.fullmatch(k)) and found[2] in text}
    all_files = Sources(text, [ENTRY])

    def classes(tests, *texts):
        return [t['name'] for t in tests if any(p in name for p in texts for name in t['tests'])]

    def enough(tests):  # a quick run also asks for classes without tests: then the files have the name
        return bool(classes(tests, *patterns)) and all(classes(tests, p) or any(p.rstrip('.').rpartition('.')[2] in text[f] for f in files) for p in patterns)

    files = all_files.files(classes(state['tests'], *patterns), of_tests)
    if files is None:
        return None
    part, key = state.get('part') or {}, key_of(inputs)
    if part.get('inputs') == key and files <= set(part['files']) and state.get('run') == output_stamp(RUN):
        return part if enough(part['tests']) else None
    say(f'compiling {len(files)} of {len(text)} test files')
    PART.mkdir(exist_ok=True)
    (PART / 'Namespaces.cs').write_text(all_files.namespaces())
    process = Compile(TESTS).some([*sorted(files, key=str.upper), str(PART / 'Namespaces.cs')]).run()
    log = process.communicate()[0]
    if process.returncode:
        if all_files.lacks(log, files):
            return None
        raise BuildError(f'{TESTS} does not compile:\n{brief(log)}')
    part = {'inputs': key, 'patterns': sorted(patterns), 'files': sorted(files)}
    composed = compose(part)
    part['tests'] = list_tests(RUN)
    if snapshot() != inputs or not enough(part['tests']):
        write_state(state | {'run': None})
        return None
    write_state(state | composed)
    return part


def key_of(inputs):
    return hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()


def same_part(state, inputs, patterns):
    """The last run in this checkout asked for the same tests of the same sources, and what was compiled for it is there."""
    part = state.get('part') or {}
    return (bool(patterns) and part.get('patterns') == sorted(patterns) and part['inputs'] == key_of(inputs) and set(state.get('dirty', [])) <= {TESTS}
            and reusable(state) and state['run'] == output_stamp(RUN))


def external_unchanged(state):
    return all(os.path.exists(p) and stamp(p) == s for p, s in state['external'].items())


def plugin_object(state, build=OUT):
    """The plugin MSBuild would copy to the output is the one there."""
    folder, assembly = PROJECTS[PLUGIN]
    made = build / 'obj' / folder / 'release' / f'{assembly}.dll'
    return state['outputs'].get(made.name) == (file_hash(made) if made.exists() else None)


def reusable(state):
    """What the last build here wrote is still there."""
    return state.get('root') == str(ROOT) and state['outputs'] == output_stamp() and plugin_object(state) and external_unchanged(state)


def built(state, inputs):
    return state.get('root') == str(ROOT) and not state.get('dirty') and state['inputs'] == inputs and external_unchanged(state) and state['outputs'] == output_stamp()


def current(state, inputs, whole):
    """The build is, and so is the folder the tests run from (with the packages precompiled, for the whole suite)."""
    return built(state, inputs) and (state.get('native') or not whole) and state.get('run') == output_stamp(RUN) and not state.get('part')


def load_state():
    try:
        return json.loads(STATE.read_text())
    except (OSError, ValueError):
        return {}


def write_state(state):
    temporary = STATE.with_suffix('.tmp')
    temporary.write_text(json.dumps(state))
    os.replace(temporary, STATE)


if __name__ == '__main__':
    try:
        _, _, result = ensure(rebuild='--rebuild' in sys.argv, say=lambda text: print(text, file=sys.stderr))
        print(result)
    except BuildError as error:
        sys.exit(str(error))
