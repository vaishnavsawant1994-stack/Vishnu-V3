from __future__ import annotations

import os
from pathlib import Path


def assert_private_file(path: Path) -> None:
    """Check owner-only POSIX modes or the equivalent Windows DACL."""
    if os.name != "nt":
        assert path.stat().st_mode & 0o077 == 0
        return

    import win32api
    import win32security

    descriptor = win32security.GetNamedSecurityInfo(
        str(path), win32security.SE_FILE_OBJECT,
        win32security.DACL_SECURITY_INFORMATION,
    )
    acl = descriptor.GetSecurityDescriptorDacl()
    current_user = win32security.LookupAccountName(None, win32api.GetUserName())[0]
    allowed_sids = {
        win32security.ConvertSidToStringSid(current_user),
        "S-1-3-4",  # OWNER RIGHTS
        "S-1-5-18",  # Local System
        "S-1-5-32-544",  # Local Administrators
    }
    owner_rights_granted = False
    for index in range(acl.GetAceCount()):
        ace = acl.GetAce(index)
        if ace[0][0] != win32security.ACCESS_ALLOWED_ACE_TYPE:
            continue
        sid = win32security.ConvertSidToStringSid(ace[2])
        assert sid in allowed_sids, f"unexpected principal can read private file: {sid}"
        if sid == "S-1-3-4":
            file_all_access = 0x1F01FF
            owner_rights_granted = (ace[1] & file_all_access) == file_all_access
    assert owner_rights_granted, "the file owner must retain full access"
