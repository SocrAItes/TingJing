"""Fetch the pinned public IJCAI-2026 kdens3 submission artifacts."""

import argparse
import json
from pathlib import Path
import subprocess

from dataset import digest


REPOSITORY = "Dannibal/ijcai-mahjong-ckpts-2026"
REVISION = "6964d80b9f8a6670dda44f14b664c61112f61009"
FILES = {
    "feature.py": "bad9976fd01b7f595cc6d840d7df91fb61993cf59a8f6131053ac921d58112b6",
    "numpy_resfused.py": "bf8f070b7a642b10a4208d412bbf3cf4f2ceb3c185f16c0df2237e0b46df7c04",
    "kdens_s0_fp16.npz": "b2d8bc289b0822e1d3e9d04eba3b6b3c435cd37a941875fc3af638cf84ef6e82",
    "kdens_s1_fp16.npz": "132e110197f31c05b9d5b39120aa3fe73ac491a55b480314d98abc9fa68319e9",
    "kdens_s2_fp16.npz": "73483924cedc86fe6bba2fe7d299127899299bddf429f4d0373364daf5565460",
}


def provenance():
    return dict(type="ijcai-public-submission", name="kdens3", repository=REPOSITORY,
                revision=REVISION, files=FILES.copy(), license="MIT (upstream model card)",
                source="https://huggingface.co/" + REPOSITORY + "/tree/" + REVISION + "/champion")


def verify(directory):
    directory = Path(directory)
    for name, expected in FILES.items():
        if not (directory / name).is_file() or digest(directory / name) != expected:
            raise ValueError("missing or incompatible IJCAI artifact: " + name)
    return provenance()


def fetch(directory, endpoint="https://hf-mirror.com"):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    if not endpoint.startswith("https://"):
        raise ValueError("model endpoint must use HTTPS")
    for name, expected in FILES.items():
        path = directory / name
        if path.is_file() and digest(path) == expected:
            continue
        partial = path.with_suffix(path.suffix + ".partial")
        url = endpoint.rstrip("/") + "/" + REPOSITORY + "/resolve/" + REVISION + "/champion/" + name
        subprocess.run(["curl", "-fsSL", "--retry", "2", "--connect-timeout", "15", "--max-time", "300",
                        url, "-o", str(partial)], check=True)
        if digest(partial) != expected:
            raise ValueError("IJCAI artifact checksum mismatch: " + name)
        partial.replace(path)
    result = verify(directory)
    (directory / "provenance.json").write_text(json.dumps(dict(result, downloadEndpoint=endpoint), indent=2) + "\n")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=Path("artifacts/ijcai-kdens3"))
    parser.add_argument("--endpoint", default="https://hf-mirror.com")
    args = parser.parse_args()
    try:
        print(json.dumps(fetch(args.directory, args.endpoint)))
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, str(error) + "\n")


if __name__ == "__main__":
    main()
