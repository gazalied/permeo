// Build one undirected bridge forest per access mode before any visual tiling.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

using Id = std::uint32_t;
constexpr Id none = std::numeric_limits<Id>::max();
struct Node { std::int32_t x, y, flags; };
struct Edge { Id a, b, flags, way, offset; };
struct Ends { Id a = none, b = none; };
struct Arc { Id to, edge; };
struct Feature { Id category = 0, ordinal = 0, cut = 0, group = 0; };
struct Cut {
    Id id, lo, hi, from, to, length, otherLength, junctions, otherJunctions, frontiers;
};
struct Block {
    std::vector<Arc> neighbors;
    std::uint64_t length = 0, internal = 0;
    Id junctions = 0, frontier = 0, parent = none, cut = none;
    Id ordinal = 0, last = 0, group = 0, root = none;
};

template<class T> std::vector<T> read(const std::string& path) {
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    auto size = file.tellg();
    if (size < 0 || size % sizeof(T)) throw std::runtime_error("Invalid input " + path);
    std::vector<T> result(static_cast<std::size_t>(size) / sizeof(T));
    file.seekg(0);
    if (size && !file.read(reinterpret_cast<char*>(result.data()), size))
        throw std::runtime_error("Incomplete input " + path);
    return result;
}

bool eligible(const Edge& edge, char mode) {
    if (mode == 'p') return true;
    if (mode == 'w') return edge.flags & 12;
    return (edge.flags & 3) && (mode != 'n' || !(edge.flags & 16));
}

Id measure(const Node& a, const Node& b) {
    // Decimeters, using a local longitude scale at the center of Jabodetabek.
    return std::max(1L, std::lround(std::hypot((a.x - b.x) * .994, a.y - b.y) * .111195));
}

bool frontier(const Node& node) {
    // Source overscan retains the vertices of streets crossing the data bounds.
    return node.x < 1062802500 || node.x > 1073797500 || node.y < -68797500 || node.y > -51402500;
}

void calculate(const std::vector<Node>& nodes, const std::vector<Edge>& edges,
               const std::string& output, char mode) {
    std::vector<Ends> ends(edges.size());
    std::vector<Id> originals;
    std::vector<Id> offset(nodes.size() + 1);
    const int barrier = mode == 'p' ? 0 : mode == 'w' ? 2 : 1;
    auto endpoint = [&](Id index) -> Id {
        if (!(nodes[index].flags & barrier)) return index;
        originals.push_back(index);
        offset.push_back(0);
        return nodes.size() + originals.size() - 1;
    };
    std::vector<Id> lengths(edges.size());
    for (Id i = 0; i < edges.size(); ++i) {
        if (!eligible(edges[i], mode)) continue;
        const auto& edge = edges[i];
        auto& end = ends[i];
        end = {endpoint(edge.a), endpoint(edge.b)};
        ++offset[end.a + 1];
        ++offset[end.b + 1];
        lengths[i] = measure(nodes[edge.a], nodes[edge.b]);
    }
    for (Id i = 1; i < offset.size(); ++i) offset[i] += offset[i - 1];
    const Id n = offset.size() - 1;
    std::vector<Arc> arcs(offset.back());
    auto next = offset;
    for (Id i = 0; i < edges.size(); ++i) {
        auto [a, b] = ends[i];
        if (a == none) continue;
        arcs[next[a]++] = {b, i};
        arcs[next[b]++] = {a, i};
    }

    std::vector<bool> bridge(edges.size());
    {
        auto cursor = offset;
        std::vector<Id> order(n), low(n), parent(n, none), cut(n, none);
        Id now = 0;
        for (Id i = 0; i < n; ++i) {
            if (order[i] || offset[i] == offset[i + 1]) continue;
            order[i] = low[i] = ++now;
            for (Id u = i; u != none;) {
                if (cursor[u] == offset[u + 1]) {
                    Id p = parent[u];
                    if (p != none) {
                        low[p] = std::min(low[p], low[u]);
                        bridge[cut[u]] = low[u] > order[p];
                    }
                    u = p;
                    continue;
                }
                const auto [v, e] = arcs[cursor[u]++];
                if (e == cut[u]) continue;
                if (order[v]) {
                    low[u] = std::min(low[u], order[v]);
                } else {
                    order[v] = low[v] = ++now;
                    parent[v] = u;
                    cut[v] = e;
                    u = v;
                }
            }
        }
    }

    std::vector<Id> blockFor(n, none), pending;
    std::vector<Block> blocks;
    for (Id i = 0; i < n; ++i) {
        if (blockFor[i] != none || offset[i] == offset[i + 1]) continue;
        const Id block = blocks.size();
        blockFor[i] = block;
        blocks.emplace_back();
        auto& item = blocks.back();
        pending.assign(1, i);
        for (Id j = 0; j < pending.size(); ++j) {
            Id u = pending[j];
            item.junctions += offset[u + 1] - offset[u] >= 3;
            item.frontier += frontier(nodes[u < nodes.size() ? u : originals[u - nodes.size()]]);
            for (Id a = offset[u]; a < offset[u + 1]; ++a) {
                const auto [v, e] = arcs[a];
                if (bridge[e]) continue;
                if (u < v) item.internal += lengths[e];
                if (u == v && (a == offset[u] || arcs[a - 1].edge != e)) item.internal += lengths[e];
                if (blockFor[v] == none) {
                    blockFor[v] = block;
                    pending.push_back(v);
                }
            }
        }
        item.length = item.internal;
    }
    for (Id i = 0; i < edges.size(); ++i) {
        if (!bridge[i]) continue;
        Id a = blockFor[ends[i].a], b = blockFor[ends[i].b];
        blocks[a].neighbors.push_back({b, i});
        blocks[b].neighbors.push_back({a, i});
    }
    arcs.clear();
    arcs.shrink_to_fit();
    std::vector<Feature> features(edges.size());
    std::ofstream cuts(output + "/cuts-" + mode + ".bin", std::ios::binary);
    Id clock = 0;
    std::vector<Id> visit, stack;
    for (Id i = 0; i < blocks.size(); ++i) {
        if (blocks[i].root != none) continue;
        Id root = i;
        pending.assign(1, i);
        blocks[i].root = i;
        for (Id j = 0; j < pending.size(); ++j) {
            Id u = pending[j];
            const auto& a = blocks[u];
            const auto& b = blocks[root];
            if (a.internal > b.internal ||
                (a.internal == b.internal && a.neighbors.size() > b.neighbors.size())) root = u;
            for (auto [v, e] : a.neighbors) {
                if (blocks[v].root != none) continue;
                blocks[v].root = i;
                pending.push_back(v);
            }
        }

        visit.clear();
        stack.assign(1, root);
        while (!stack.empty()) {
            Id u = stack.back();
            stack.pop_back();
            auto& item = blocks[u];
            item.ordinal = item.last = ++clock;
            visit.push_back(u);
            for (const auto [v, e] : item.neighbors) {
                if (v == item.parent) continue;
                blocks[v].parent = u;
                blocks[v].cut = e;
                stack.push_back(v);
            }
        }
        for (auto pos = visit.rbegin(); pos != visit.rend(); ++pos) {
            auto& a = blocks[*pos];
            if (a.parent == none) continue;
            auto& b = blocks[a.parent];
            b.length += a.length + lengths[a.cut];
            b.internal += a.internal;
            b.junctions += a.junctions;
            b.frontier += a.frontier;
            b.last = std::max(b.last, a.last);
        }
        const auto& whole = blocks[root];
        for (Id u : visit) {
            auto& a = blocks[u];
            if (a.parent == none) continue;
            auto& connector = features[a.cut];
            const bool large = (a.length >= 3000 && a.junctions >= 3) || a.internal >= 2500;
            const bool uncertain = a.frontier > 0;
            const Id reference = a.cut + 1;
            connector = {uncertain ? 4U : large ? 3U : 2U, a.ordinal, reference, blocks[a.parent].group};
            a.group = blocks[a.parent].group;
            if (!a.group && large && !uncertain) a.group = reference;
            const Cut stats{reference, a.ordinal, a.last, whole.ordinal, whole.last,
                            Id(a.length), Id(whole.length - a.length - lengths[a.cut]),
                            a.junctions, whole.junctions - a.junctions,
                            Id(uncertain) + 2 * Id(whole.frontier > a.frontier)};
            cuts.write(reinterpret_cast<const char*>(&stats), sizeof stats);
        }
    }

    for (Id i = 0; i < edges.size(); ++i) {
        if (ends[i].a == none || bridge[i]) continue;
        const auto& a = blocks[blockFor[ends[i].a]];
        features[i] = {1, a.ordinal, 0, a.group};
    }
    std::ofstream result(output + "/mode-" + mode + ".bin", std::ios::binary);
    result.write(reinterpret_cast<const char*>(features.data()), features.size() * sizeof(Feature));
    if (!result || !cuts) throw std::runtime_error("Could not write dependency analysis");
    std::cout << mode << ": " << blocks.size() << " bridge-connected components\n";
}

int main(int argc, char** argv) {
    if (argc != 2) return 2;
    static_assert(sizeof(Node) == 12 && sizeof(Edge) == 20 && sizeof(Feature) == 16 && sizeof(Cut) == 40);
    try {
        std::string directory = argv[1];
        auto nodes = read<Node>(directory + "/nodes.bin");
        auto edges = read<Edge>(directory + "/edges.bin");
        for (char mode : {'p', 'w', 'c', 'n'}) calculate(nodes, edges, directory, mode);
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n';
        return 1;
    }
}
