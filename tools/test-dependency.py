"""Original-node bridge forest fixtures for the publication pipeline."""
from array import array
from pathlib import Path
import subprocess
import sys
import tempfile


def read(path, size):
    rows = array("I")
    rows.frombytes(path.read_bytes())
    return [tuple(rows[i:i + size]) for i in range(0, len(rows), size)]


def write(path, item, content):
    with path.open("wb") as output:
        array(item, content).tofile(output)


exe = Path(sys.argv[1]).resolve()
with tempfile.TemporaryDirectory() as work:
    folder = Path(work)
    coords = [(0, 0), (0, 40000), (50000, 40000), (50000, 0),
              (60000, 10000), (60000, 30000), (85000, 30000), (85000, 10000),
              (95000, 12000), (95000, 28000), (115000, 28000), (115000, 12000),
              (118000, 12000), (130000, 12000)]
    nodes = [value for i, (x, y) in enumerate(coords) for value in (1068000000 + x, -63000000 + y, 1 if i == 13 else 0)]
    links = ([(i, b, 15) for i, b in [(0, 1), (1, 2), (2, 3), (3, 0)]]
             + [(3, 4, 15)] +
             [(i, b, 15) for i, b in [(4, 5), (5, 6), (6, 7), (7, 4)]]
             + [(7, 8, 15)] +
             [(i, b, 15) for i, b in [(8, 9), (9, 10), (10, 11), (11, 8)]]
             + [(11, 12, 15), (2, 5, 0), (4, 5, 15), (12, 13, 15)])
    write(folder / "nodes.bin", "i", nodes)
    write(folder / "edges.bin", "I", [value for i, (a, b, flags) in enumerate(links)
                                     for value in (a, b, flags, i, 0)])
    subprocess.run([exe, folder], check=True, capture_output=True)
    walk = read(folder / "mode-w.bin", 4)
    physical = read(folder / "mode-p.bin", 4)
    cuts = {row[0]: row for row in read(folder / "cuts-w.bin", 10)}
    assert physical[4][0] == 1 and physical[15][0] == 1, "restricted second entrance makes a physical cycle"
    assert walk[15][0] == 0, "restricted road retained in the asset and excluded from Walk"
    assert walk[4][0] == 3 and walk[9][0] == 3
    assert walk[6][0] == 1 and walk[6][3] == 5
    assert walk[10][0] == 1 and walk[10][3] == 5, "do not double-count nested dyed regions"
    assert walk[14][0] == 2
    assert cuts[5][1] <= cuts[10][1] <= cuts[10][2] <= cuts[5][2]
    assert cuts[5][5] > cuts[10][5]
    assert cuts[5][6] > 0 and cuts[5][8] > 0
    assert walk[5][0] == walk[16][0] == 1, "parallel edges are cycles"
print("Passed continuous bridge components, nested dependency, restricted alternatives, and parallel-edge fixtures.")
