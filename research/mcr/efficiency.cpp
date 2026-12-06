// C boundary for the pinned official shanten implementation. No game state here.
#include "shanten.h"
#include <limits>

extern "C" int tingjing_shanten(const int *counts, int fixed, int *distances, int *useful) {
    if (!counts || !distances || !useful || fixed < 0 || fixed > 4) return 1;
    mahjong::tile_t tiles[13];
    int size = 0;
    // TingJing orders suits as wan/tong/tiao; upstream uses wan/tiao/tong.
    auto native = [](int id) { return id < 9 || id >= 27 ? id : id < 18 ? id + 9 : id - 9; };
    for (int id = 0; id < 34; ++id) {
        if (counts[id] < 0 || counts[id] > 4 || size + counts[id] > 13) return 1;
        for (int n = 0; n < counts[id]; ++n) tiles[size++] = mahjong::all_tiles[native(id)];
    }
    if (size != 13 - 3 * fixed) return 1;
    using Function = int (*)(const mahjong::tile_t *, intptr_t, mahjong::useful_table_t *);
    Function functions[] = {mahjong::basic_form_shanten, mahjong::seven_pairs_shanten,
        mahjong::thirteen_orphans_shanten, mahjong::honors_and_knitted_tiles_shanten,
        mahjong::knitted_straight_shanten};
    for (int form = 0; form < 5; ++form) {
        mahjong::useful_table_t table = {};
        int distance = functions[form](tiles, size, &table);
        distances[form] = distance == std::numeric_limits<int>::max() ? 99 : distance;
        for (int id = 0; id < 34; ++id) useful[form * 34 + id] = table[mahjong::all_tiles[native(id)]];
    }
    return 0;
}
