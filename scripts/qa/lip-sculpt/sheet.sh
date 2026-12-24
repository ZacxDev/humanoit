#!/usr/bin/env bash
# Assemble private study sheets from the Playwright output.
set -euo pipefail
umask 077
cd /tmp/hd-lipsculpt
[[ $1 =~ ^v[1-8]$ ]]
font=$(fc-match -f '%{file}' 'DejaVu Sans')
label(){
  magick -size "$1" xc:'#24232a' -font "$font" -pointsize 14 -fill white -gravity center -annotate 0 "$2" miff:-
}
row(){
  label 104x140 "$1" | magick - "$2-0.png" "$2-39.png" "$2--39.png" "$2-detail.png" +append miff:-
}
{
  label 104x36 'Left bite'
  for title in 'Front' '+39 degrees' '−39 degrees' 'Detail'; do label 280x36 "$title"; done
} | magick - +append title.png
{
  row Picker picker
  row "$1" "$1"
} | magick title.png - -append comparison.png
{
  for id in picker v{1..8};do
    label 104x140 "$id" | magick - "$id-0.png" "$id-39.png" "$id--39.png" +append miff:-
  done
} | magick - -append iterations.png
