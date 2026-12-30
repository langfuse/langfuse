# dumb-init

The web and worker images use dumb-init as PID 1. This directory contains the unmodified static executables from [Yelp/dumb-init v1.2.5](https://github.com/Yelp/dumb-init/releases/tag/v1.2.5).

| Local file | Upstream release asset |
| --- | --- |
| `dumb-init-amd64` | `dumb-init_1.2.5_x86_64` |
| `dumb-init-arm64` | `dumb-init_1.2.5_aarch64` |

For an upgrade, download both new release assets, verify each against the publisher’s `sha256sums`, then update the binaries, `SHA256SUMS`, the release reference, and the applicable notices together. Build both architectures and run `dumb-init --version` in each image. The Dockerfiles verify the checked-in bytes before installing the binary for the target architecture. [Release checksums](https://github.com/Yelp/dumb-init/releases/download/v1.2.5/sha256sums)

The release recipe statically links musl. The runtime images include the Yelp license and musl notices from the Debian Buster build environment. [Upstream build](https://github.com/Yelp/dumb-init/blob/89c1502b9d40b5cb4a844498b14d74ba1dd559bf/Makefile) · [Yelp license](https://github.com/Yelp/dumb-init/blob/89c1502b9d40b5cb4a844498b14d74ba1dd559bf/LICENSE) · [musl copyright](https://sources.debian.org/src/musl/1.1.21-2/COPYRIGHT/) · [Component notices](https://sources.debian.org/src/musl/1.1.21-2/debian/copyright/)
