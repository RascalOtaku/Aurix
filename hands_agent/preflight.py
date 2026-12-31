#!/usr/bin/env python3
"""hands_agent/preflight.py - can this PC host AURIX's virtual desktop? It only reads; it installs, starts and changes nothing.

    python preflight.py

The desktop gets 4 processor cores, 6 GB of memory and 30 GB of disk (this project's estimate, NVIDIA gives no figures), so GO needs
8 GB of memory free right now, 40 GB of disk free, 6 cores and hardware virtualization. Stdlib only.
"""
from __future__ import annotations

import os
import platform
import re
import shutil
import subprocess
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

NEED_MEMORY_GB, NEED_DISK_GB, NEED_CORES = 8.0, 40.0, 6
_PS = ["powershell", "-NoProfile", "-NonInteractive", "-Command"]
READS: Dict[str, List[str]] = {                                               # every command this script can run
    "win_memory": _PS + ["(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory"],
    "win_virtual": _PS + ["$c=Get-CimInstance Win32_ComputerSystem; $p=Get-CimInstance Win32_Processor; "
                          "[bool]($c.HypervisorPresent -or $p.VirtualizationFirmwareEnabled)"],
    "win_edition": _PS + ["(Get-CimInstance Win32_OperatingSystem).Caption"],
    "mac_memory": ["vm_stat"],
    "mac_virtual": ["sysctl", "-n", "kern.hv_support"],
    "gpu": ["nvidia-smi", "--query-gpu=name,memory.total,memory.free", "--format=csv,noheader"],
    "multipass": ["multipass", "version"],
}


def read(name: str, run: Callable = subprocess.run) -> str:
    cmd = READS[name]
    if not shutil.which(cmd[0]):
        return ""
    try:
        return run(cmd, capture_output=True, text=True, timeout=20).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def free_memory_gb(system: str) -> Optional[float]:
    try:
        if system == "Linux":
            return int(re.search(r"MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text())[1]) / 1048576
        if system == "Windows":
            return int(read("win_memory")) / 1048576
        if system == "Darwin":
            text = read("mac_memory")
            page = int(re.search(r"page size of (\d+)", text)[1])
            return sum(int(re.search(rf"Pages {k}:\s+(\d+)", text)[1]) for k in ("free", "inactive", "speculative")) * page / 1024 ** 3
    except (OSError, TypeError, ValueError):
        pass
    return None


def virtualization(system: str) -> Optional[bool]:
    if system == "Linux":
        return os.path.exists("/dev/kvm")
    answer = read({"Windows": "win_virtual", "Darwin": "mac_virtual"}.get(system, "mac_virtual")).lower()
    return None if not answer else answer in ("true", "1")


def judge(memory: Optional[float], disk: float, cores: int, virtual: Optional[bool]) -> Tuple[bool, List[str]]:
    why = []
    if memory is None:
        why.append("free memory could not be read")
    elif memory < NEED_MEMORY_GB:
        why.append(f"only {memory:.1f} GB of memory is free, {NEED_MEMORY_GB:.0f} GB is needed (close programs and run this again to see the best case)")
    if disk < NEED_DISK_GB:
        why.append(f"only {disk:.0f} GB of disk is free, {NEED_DISK_GB:.0f} GB is needed")
    if cores < NEED_CORES:
        why.append(f"{cores} processor threads, {NEED_CORES} are needed")
    if not virtual:
        why.append("hardware virtualization is off or could not be read (it is a BIOS setting)")
    return not why, why


def main() -> int:
    system, home = platform.system(), Path.home()
    memory, disk, cores, virtual = free_memory_gb(system), shutil.disk_usage(home).free / 1024 ** 3, os.cpu_count() or 0, virtualization(system)
    print(f"System          {read('win_edition') or platform.platform()}")
    print(f"Processor       {cores} threads")
    print(f"Memory free     {f'{memory:.1f} GB' if memory is not None else 'unknown'}")
    print(f"Disk free       {disk:.0f} GB (home drive)")
    print(f"Virtualization  {'on' if virtual else 'off or unknown'}")
    print(f"Graphics card   {read('gpu') or 'no NVIDIA card found (fine: the vision model can run on another PC)'}")
    print(f"Multipass       {(read('multipass') or 'not installed yet').splitlines()[0]}")
    go, why = judge(memory, disk, cores, virtual)
    print("\n" + ("GO      this PC can host AURIX's desktop" if go else "NO-GO   " + "\n        ".join(why)))
    return 0 if go else 1


if __name__ == "__main__":
    raise SystemExit(main())
