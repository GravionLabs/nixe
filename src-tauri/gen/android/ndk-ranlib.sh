#!/bin/sh
# `llvm-ranlib` of the NDK, for `.cargo/config.toml`. The host folder is linux-x86_64 or darwin-x86_64.
if [ -z "$NDK_HOME" ]; then
  echo "ndk-ranlib.sh: NDK_HOME is not set (see docs/android.md)" >&2
  exit 1
fi
for tool in "$NDK_HOME"/toolchains/llvm/prebuilt/*/bin/llvm-ranlib; do
  [ -x "$tool" ] && exec "$tool" "$@"
done
echo "ndk-ranlib.sh: no llvm-ranlib below $NDK_HOME" >&2
exit 1
