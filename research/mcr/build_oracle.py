"""Build the pinned official C++ judge plus an observation-only JSONL harness."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request


OFFICIAL_COMMIT = "5e818212d833a74f0ed1f4e6fb24c5b533a48ef9"
SOURCES = {
    "official.tar.gz": (
        "https://codeload.github.com/ailab-pku/Chinese-Standard-Mahjong/tar.gz/" + OFFICIAL_COMMIT,
        "233fcb519ee249e86bfa28d95a5dd624d2298125d67f1d31484770a9be4417b4"),
    "jsoncpp.tar.gz": (
        "https://codeload.github.com/open-source-parsers/jsoncpp/tar.gz/refs/tags/1.9.5",
        "f409856e5920c18d0c2fb85276e24ee607d2a09b5e7d5f0a371368903c275da2"),
    "boost.tar.bz2": (
        "https://archives.boost.io/release/1.85.0/source/boost_1_85_0.tar.bz2",
        "7009fe1faa1697476bdc7027703a2badb84e849b7b0baad5086b087b971f8617"),
}


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def source_archive(directory, name, url, expected):
    path = directory / name
    if not path.exists():
        temporary = path.with_suffix(path.suffix + ".part")
        with urllib.request.urlopen(url, timeout=60) as response, temporary.open("wb") as target:
            shutil.copyfileobj(response, target)
        temporary.replace(path)
    if sha256(path) != expected:
        raise ValueError("source checksum mismatch: " + name)
    return path


def extract(archive, directory, allowed):
    with tarfile.open(archive) as source:
        for member in source:
            parts = Path(member.name).parts
            relative = Path(*parts[1:])
            if not allowed(relative) or member.isdir():
                continue
            if not member.isfile() or relative.is_absolute() or ".." in relative.parts:
                raise ValueError("unsafe archive member: " + member.name)
            target = directory / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            with source.extractfile(member) as stream, target.open("wb") as output:
                shutil.copyfileobj(stream, output)


def build(directory, compiler="clang++"):
    directory = Path(directory).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    archives = {name: source_archive(directory, name, *spec) for name, spec in SOURCES.items()}
    wrapper = Path(__file__).with_name("oracle.cpp")
    with tempfile.TemporaryDirectory(prefix="tingjing-oracle-") as temporary:
        root = Path(temporary)
        official, jsoncpp, boost = (root / name for name in ("official", "jsoncpp", "boost"))
        extract(archives["official.tar.gz"], official,
                lambda path: path == Path("judge/main.cpp") or str(path).startswith(
                    "fan-calculator-usage/ChineseOfficialMahjongHelper/Classes/mahjong-algorithm/"))
        extract(archives["jsoncpp.tar.gz"], jsoncpp,
                lambda path: str(path).startswith(("include/", "src/lib_json/")))
        extract(archives["boost.tar.bz2"], boost, lambda path: str(path).startswith("boost/"))
        (root / "official_judge.cpp").symlink_to(official / "judge/main.cpp")
        (root / "MahjongGB").symlink_to(official / "fan-calculator-usage/ChineseOfficialMahjongHelper/Classes/mahjong-algorithm")
        includes = root / "include"
        includes.mkdir()
        (includes / "jsoncpp").symlink_to(jsoncpp / "include/json")
        binary = directory / "oracle"
        command = [compiler, "-std=c++14", "-O2", "-D_BOTZONE_ONLINE", "-I" + str(root),
                   "-I" + str(includes), "-I" + str(jsoncpp / "include"), "-I" + str(boost), str(wrapper)]
        command += [str(jsoncpp / "src/lib_json" / name) for name in ("json_reader.cpp", "json_value.cpp", "json_writer.cpp")]
        command += ["-o", str(binary)]
        subprocess.run(command, check=True, capture_output=True, text=True)
        provenance = dict(officialCommit=OFFICIAL_COMMIT, officialSourceSha256=sha256(official / "judge/main.cpp"),
                          wrapperSha256=sha256(wrapper), binarySha256=sha256(binary),
                          sources={name: dict(url=url, sha256=digest) for name, (url, digest) in SOURCES.items()},
                          compiler=subprocess.check_output([compiler, "--version"], text=True).splitlines()[0])
        binary.with_suffix(".provenance.json").write_text(json.dumps(provenance, indent=2) + "\n")
    return binary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build-dir", type=Path, default=Path("artifacts/mcr-oracle-build"))
    parser.add_argument("--compiler", default="clang++")
    args = parser.parse_args()
    try:
        print(build(args.build_dir, args.compiler))
    except subprocess.CalledProcessError as error:
        parser.exit(1, error.stderr or str(error))
    except (OSError, ValueError) as error:
        parser.exit(1, str(error) + "\n")


if __name__ == "__main__":
    main()
