"""Print the full HDF5 tree of a NISAR product (names, shapes, dtypes, small values)."""
import sys
import h5py
import numpy as np

path = sys.argv[1]
max_items = int(sys.argv[2]) if len(sys.argv) > 2 else 100000

def show(name, obj):
    if isinstance(obj, h5py.Dataset):
        line = f"D {name} shape={obj.shape} dtype={obj.dtype}"
        if obj.size <= 4 and obj.dtype.kind in "SOUiufb":
            try:
                v = obj[()]
                if isinstance(v, bytes):
                    v = v.decode(errors="replace")
                line += f" value={v!r}"[:300]
            except Exception as e:
                line += f" <err {e}>"
        if obj.chunks:
            line += f" chunks={obj.chunks}"
        if obj.compression:
            line += f" comp={obj.compression}"
        print(line)
        for k, v in obj.attrs.items():
            if isinstance(v, bytes):
                v = v.decode(errors="replace")
            print(f"    @{k}={str(v)[:200]}")
    else:
        print(f"G {name}")

with h5py.File(path, "r") as f:
    f.visititems(show)
