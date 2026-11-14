from numogram import model as m


def test_digital_reduction():
    assert m.reduce(0) == 0
    assert m.reduce(9) == 9
    assert m.reduce(10) == 1
    assert m.reduce(36) == 9
    assert m.reduce(45) == 9
    assert m.reduce(28) == 1  # 28 -> 10 -> 1, needs repeated reduction


def test_syzygies_pair_to_nine_and_partition_zones():
    zones = [z for s in m.SYZYGIES for z in s]
    assert sorted(zones) == list(range(10))
    assert all(a + b == 9 for a, b in m.SYZYGIES)


def test_currents_are_syzygy_differences():
    assert {s: m.current(s) for s in m.SYZYGIES} == {
        (9, 0): 9, (8, 1): 7, (7, 2): 5, (6, 3): 3, (5, 4): 1,
    }


def test_regions():
    assert m.region(9) == m.region(0) == "PLEX"
    assert m.region(3) == m.region(6) == "WARP"
    assert {z for z in range(10) if m.region(z) == "TIME-CIRCUIT"} == {1, 2, 4, 5, 7, 8}


def test_current_flow_closes_within_each_region():
    # Following a current to its target zone, then that zone's syzygy current...
    assert m.current_cycle(7) == [7, 5, 1]
    assert m.current_cycle(3) == [3]
    assert m.current_cycle(9) == [9]


def test_gates_are_reduced_cumulations():
    assert m.GATES == {0: 0, 1: 1, 2: 3, 3: 6, 4: 1, 5: 6, 6: 3, 7: 1, 8: 9, 9: 9}


def test_pandemonium_has_45_demons_one_per_zone_pair():
    pairs = [d.pair for d in m.DEMONS]
    assert len(pairs) == 45
    assert len(set(pairs)) == 45
    assert all(a > b for a, b in pairs)
    assert sorted(d.mesh for d in m.DEMONS) == list(range(45))


def test_mesh_numbering_anchors():
    by_pair = {d.pair: d for d in m.DEMONS}
    assert by_pair[(1, 0)].mesh == 0
    assert by_pair[(9, 0)].mesh == 36


def test_only_syzygetic_demons_are_named():
    named = {d.pair: d.name for d in m.DEMONS if d.name}
    assert named == {
        (9, 0): "UTTUNUL", (8, 1): "MURRUMUR", (7, 2): "ODDUBB",
        (6, 3): "DJYNXX", (5, 4): "KATAK",
    }
