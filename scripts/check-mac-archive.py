"""Reject account names in Mac update archives without logging their values."""

import sys
import tarfile

for path in sys.argv[1:]:
    with tarfile.open(path, "r:gz") as archive:
        for member in archive:
            if member.uname or member.gname:
                sys.exit("Mac update archive contains an owner or group name. Rebuild with --numeric-owner.")
