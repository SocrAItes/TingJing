// Observation-only harness: the official judge source is included unmodified.
#include <sstream>
#include <unistd.h>
#include <sys/wait.h>
#define main official_main
#include "official_judge.cpp"
#undef main

static int result_fd;
static std::ostringstream captured_output;

static void emit_result() {
    Json::Value envelope, state;
    Json::Reader reader;
    if (!reader.parse(captured_output.str(), envelope["output"])) {
        envelope["error"] = "judge did not emit JSON";
    }
    state["roundStage"] = roundStage;
    state["lastTile"] = lastTile;
    state["lastOp"] = lastOp;
    state["lastBUGANG"] = lastBUGANG;
    for (int seat = 0; seat < 4; ++seat) {
        Json::Value player;
        player["hand"] = Json::Value(Json::arrayValue);
        player["wall"] = Json::Value(Json::arrayValue);
        player["pack"] = Json::Value(Json::arrayValue);
        for (const auto &tile : playerData[seat].tile) player["hand"].append(tile);
        for (const auto &tile : playerData[seat].pTileWall) player["wall"].append(tile);
        for (const auto &pack : playerData[seat].pack) {
            Json::Value item;
            item["type"] = pack.type;
            item["tile"] = pack.tile;
            item["offer"] = pack.offer;
            player["pack"].append(item);
        }
        state["players"].append(player);
    }
    for (const auto &item : shownTile) state["shown"][item.first] = item.second;
    envelope["state"] = state;
    const std::string encoded = Json::FastWriter().write(envelope);
    size_t offset = 0;
    while (offset < encoded.size()) {
        ssize_t written = write(result_fd, encoded.data() + offset, encoded.size() - offset);
        if (written <= 0) _exit(2);
        offset += static_cast<size_t>(written);
    }
    _exit(0);
}

int main() {
    std::string line;
    while (std::getline(std::cin, line)) {
        int channel[2];
        if (pipe(channel) != 0) return 2;
        const pid_t child = fork();
        if (child < 0) return 2;
        if (child == 0) {
            close(channel[0]);
            result_fd = channel[1];
            std::istringstream input(line);
            std::cin.rdbuf(input.rdbuf());
            std::cin.clear();
            std::cout.rdbuf(captured_output.rdbuf());
            std::atexit(emit_result);
            official_main();
            std::exit(0);
        }
        close(channel[1]);
        char buffer[8192];
        std::string result;
        ssize_t count;
        while ((count = read(channel[0], buffer, sizeof(buffer))) > 0) result.append(buffer, count);
        close(channel[0]);
        int status;
        waitpid(child, &status, 0);
        if (!WIFEXITED(status) || WEXITSTATUS(status) != 0 || result.empty()) {
            std::cout << "{\"error\":\"judge child failed\"}" << std::endl;
        } else {
            std::cout << result << std::flush;
        }
    }
}
