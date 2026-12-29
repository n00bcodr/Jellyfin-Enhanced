"""Programs and libraries that tests need besides .NET, Node and Python. Without them tests fail, thousands in the backend,
and the reason gets lost among them. The runners say it before they start."""
import ctypes
import shutil
import sys


def has_library(file):
    try:
        ctypes.CDLL(file)
    except OSError:
        return False
    return True


# what the runners ask for -> (whether it is here, the sentence)
NEEDS = {
    'fontconfig': (lambda: sys.platform != 'linux' or has_library('libfontconfig.so.1'),
                   'The library libfontconfig.so.1 is missing, without which most backend tests fail: sudo apt-get install libfontconfig1'),
    'jq': (lambda: shutil.which('jq'), 'The program jq is missing, which tests of scripts/restructure-gates.sh run: sudo apt-get install jq'),
}


def missing(*names):
    """A sentence for each of these that this machine does not have."""
    return [sentence for here, sentence in map(NEEDS.get, names) if not here()]
