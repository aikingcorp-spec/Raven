#!/usr/bin/env bash
# Builds a static FFmpeg with only what the engine and its tests use.
# Run on Alpine with build-base bash nasm curl xz git linux-headers: bash ffmpeg.sh OUT_DIR
set -euo pipefail
version=9.1
sha256=1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
x264=b35605ace3ddf7c1a5d67a2eb553f034aef41d55
here=$(realpath "$(dirname "$0")/src")
out=$(realpath "$1")
work=$(mktemp -d)
cd "$work"
git init -q x264
cd x264
git fetch -q --depth 1 https://code.videolan.org/videolan/x264.git $x264
git checkout -q FETCH_HEAD
./configure --prefix="$work/lib" --enable-static --disable-cli --enable-pic --bit-depth=8
make -j"$(nproc)" install
cd ..
curl -sSfL --retry 5 --retry-all-errors -o ffmpeg.tar.xz "https://ffmpeg.org/releases/ffmpeg-$version.tar.xz"
echo "$sha256  ffmpeg.tar.xz" | sha256sum -c -
tar xJf ffmpeg.tar.xz
cd ffmpeg-$version
filters=$(paste -sd, "$here/filters.txt")
PKG_CONFIG_PATH="$work/lib/lib/pkgconfig" ./configure \
  --disable-everything --disable-autodetect --disable-doc --disable-debug --disable-network \
  --disable-ffprobe --disable-ffplay --enable-gpl --enable-libx264 --enable-zlib \
  --pkg-config-flags=--static --extra-cflags="-I$work/lib/include" \
  --extra-ldflags="-static -L$work/lib/lib" --extra-libs=-lpthread \
  --enable-parsers --enable-indev=lavfi --enable-protocol=file,pipe \
  --enable-decoder=h264,hevc,vp8,vp9,mpeg4,prores,mjpeg,png,webp,gif,rawvideo,wrapped_avframe,aac,mp3,opus,vorbis,flac,alac,pcm_s16le,pcm_s24le,pcm_s32le,pcm_f32le,pcm_u8 \
  --enable-encoder=libx264,aac,png,mjpeg,rawvideo,wrapped_avframe,pcm_s16le,pcm_f32le \
  --enable-demuxer=rawvideo,image2pipe,mov,matroska,avi,concat,image2,image_png_pipe,image_jpeg_pipe,image_webp_pipe,gif,wav,mp3,aac,flac,ogg \
  --enable-muxer=mp4,null,rawvideo,image2,framemd5,wav,pcm_f32le \
  --enable-bsf=h264_mp4toannexb,hevc_mp4toannexb,aac_adtstoasc,extract_extradata,vp9_superframe_split \
  --enable-filter="$filters,aformat,anull,aresample,format,null,scale,color,testsrc2,mandelbrot,sine,ssim,tile,select,metadata,noise,loudnorm,highpass,lowpass,volumedetect,showwavespic,pan,anullsrc"
make -j"$(nproc)" ffmpeg
strip ffmpeg
cp ffmpeg "$out/ffmpeg"
cp COPYING.GPLv2 "$out/FFMPEG-LICENSE.txt"
