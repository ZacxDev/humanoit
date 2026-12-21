// Local adapter to GroomLab's Apache-2.0 core. See LICENSES.md.
// Read only bounded RGB and mask buffers from stdin, never an image path.
#include <groomlab/reference_guides.h>
#include <algorithm>
#include <cmath>
#include <iostream>
#include <vector>

int main() {
    int w, h;
    if (!(std::cin >> w >> h) || std::cin.get() != '\n' || w < 32 || h < 32 || w > 1024 || h > 1024) return 2;
    std::vector<unsigned char> raw(4*w*h);
    if (!std::cin.read(reinterpret_cast<char*>(raw.data()), raw.size())) return 2;
    groomlab::RefImage image, mask;
    image.width = mask.width = w;
    image.height = mask.height = h;
    image.channels = 3;
    mask.channels = 1;
    for (int i=0; i<3*w*h; ++i) image.pixels.push_back(raw[i]/255.f);
    for (int i=3*w*h; i<4*w*h; ++i) mask.pixels.push_back(raw[i] ? 1.f : 0.f);
    const auto field = groomlab::orientationField(image.gray(), mask);
    const auto coarse = groomlab::coarseField(field, mask, .02f*std::max(w,h));
    const auto curl = groomlab::measureCurl(field, coarse, mask);
    if (!std::isfinite(curl.periodicShare + curl.wavelengthPx + curl.amplitude)) return 3;
    std::cout << curl.streamlines << ' ' << curl.periodicShare << ' ' << curl.wavelengthPx
              << ' ' << curl.amplitude*57.295779513 << '\n';
}
