"""Fetch and verify the pinned 221-game Botzone MCR edge-case corpus."""

import argparse
import json
from pathlib import Path
import subprocess

from dataset import digest


REPOSITORY = "Dannibal/mcr-final2026-testset"
REVISION = "6477e6266dd47da1d406c973783f53c233da166e"
GOLDEN_NAME = "mcr_final2026_golden.jsonl"
FILES = {
    GOLDEN_NAME: "3a79769daee7e9d2fe4ea5dda10d8816a9060148222a42d4c40ef7c463548862",
    "TAGS_SUMMARY.json": "842d9e16eb77dbce8e851d562bca59928f916ea84e9879b38d9c7e7ec649352a",
    "LICENSE": "913447782b210a27e41f85a4ea7316b2ce0712b405f43154ccabb0c8cbd8a80d",
    "README.md": "9e935b002f66c30c13a0e46d72485e437824b89b2d0aa0199569a8c8d7f97cd9",
    "validate_engine.py": "0f825c999adb8b0b2942310d03dedb84ec6adfb1763316cd0732ac6be5b94e44",
}


def verify(directory):
    directory = Path(directory)
    for name, expected in FILES.items():
        if not (directory / name).is_file() or digest(directory / name) != expected:
            raise ValueError("missing or changed Botzone corpus file: " + name)
    return dict(repository=REPOSITORY, revision=REVISION, files=FILES.copy(), games=221,
                source="https://huggingface.co/datasets/" + REPOSITORY + "/tree/" + REVISION,
                usage="Competition game logs, research and engineering use; see LICENSE.")


def fetch(directory, endpoint="https://hf-mirror.com"):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    if not endpoint.startswith("https://"):
        raise ValueError("dataset endpoint must use HTTPS")
    for name, expected in FILES.items():
        path = directory / name
        if path.is_file() and digest(path) == expected:
            continue
        partial = path.with_suffix(path.suffix + ".partial")
        url = endpoint.rstrip("/") + "/datasets/" + REPOSITORY + "/resolve/" + REVISION + "/" + name
        subprocess.run(["curl", "-fsSL", "--retry", "2", "--connect-timeout", "15", "--max-time", "180",
                        url, "-o", str(partial)], check=True)
        if digest(partial) != expected:
            raise ValueError("Botzone corpus checksum mismatch: " + name)
        partial.replace(path)
    result = dict(verify(directory), downloadEndpoint=endpoint)
    (directory / "provenance.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=Path("artifacts/mcr-botzone-golden"))
    parser.add_argument("--endpoint", default="https://hf-mirror.com")
    args = parser.parse_args()
    try:
        print(json.dumps(fetch(args.directory, args.endpoint)))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, str(error) + "\n")


if __name__ == "__main__":
    main()
