// Local, optional GroomLab 0.55.0 adapter. No file, network or editor access.
// Header from reference-hair.py followed by RGB and mask bytes for each camera.
#include <groomlab/guide_fit.h>
#include <groomlab/lock_guides.h>
#include <nlohmann/json.hpp>
#include <algorithm>
#include <cmath>
#include <iostream>
#include <stdexcept>
using namespace groomlab;
using Json = nlohmann::json;

static void require(bool ok) {
    if (!ok) throw std::runtime_error("invalid or incomplete reference input");
}

// Same portrait-local millimetre radii as author.js. The actual character
// and wardrobe are used at binding and review, not inferred from the photos.
static ScalpMesh surface(bool cap) {
    std::vector<Vec3f> vertices;
    std::vector<ScalpMesh::Triangle> faces;
    constexpr int n=80, m=48;
    constexpr double pi=3.141592653589793;
    for(int j=0;j<=m;j++) for(int i=0;i<n;i++){
        const double a=2*pi*i/n;
        const double base=cap ? -.06+.62*std::cos(a)+.16*std::exp(-std::pow(std::cos(a)*5,2)) : -pi/2;
        const double b=base+(pi/2-base)*j/m;
        vertices.emplace_back(84*std::sin(a)*std::cos(b),111*std::sin(b),105*std::cos(a)*std::cos(b));
    }
    for(int j=0;j<m;j++) for(int i=0;i<n;i++){
        int k=j*n+i,l=j*n+(i+1)%n;
        if(j||cap) faces.push_back({k,l,k+n});
        if(j+1<m) faces.push_back({l,l+n,k+n});
    }
    return ScalpMesh(std::move(vertices),std::move(faces));
}

static ReferenceView readView(const Json& meta) {
    ReferenceView v;
    int w=meta.at("width"),h=meta.at("height");
    double scale=meta.at("scale"),yaw=meta.at("yaw");
    require(w>=32 && h>=32 && w<=1024 && h<=1024 && scale>.1 && scale<20 && (yaw==0||yaw==90||yaw==-90||yaw==180));
    auto& c=v.camera;
    c.width=w; c.height=h;
    c.pose.rotation=rotationFromEulerXYZDegrees({0,yaw,0});
    c.pose.position={1e5*c.pose.rotation[0][2],0,1e5*c.pose.rotation[2][2]};
    c.focalPx=1e5*scale;
    c.offsetU=meta.at("cx").get<double>()-w*.5;
    c.offsetV=meta.at("cy").get<double>()-h*.5;
    require(std::abs(c.offsetU)<=w && std::abs(c.offsetV)<=h);
    for(auto* im:{&v.image,&v.mask}){
        im->width=w; im->height=h; im->channels=im==&v.mask?1:3;
        std::vector<unsigned char> data(w*h*im->channels);
        require(bool(std::cin.read(reinterpret_cast<char*>(data.data()),data.size())));
        im->pixels.reserve(data.size());
        for(auto b:data) im->pixels.push_back(b/255.f);
    }
    return v;
}

static Json path(const std::vector<Vec3f>& points){
    Json p=Json::array();
    for(auto v:points){
        require(std::isfinite(v.x+v.y+v.z));
        p.push_back({v.x,v.y,v.z});
    }
    return p;
}

int main() try {
    std::string line;
    for(int c;(c=std::cin.get())!='\n';){
        require(c!=EOF && line.size()<1000000);
        line.push_back(char(c));
    }
    const auto config=Json::parse(line);
    const auto& cameras=config.at("views");
    require(cameras.size()>=1 && cameras.size()<=4);
    std::vector<ReferenceView> views;
    for(const auto& meta:cameras) views.push_back(readView(meta));
    const auto& tracks=config.at("tracks");
    require(tracks.size()<=128);
    std::vector<std::vector<FitStroke>> strokes;
    for(const auto& track:tracks){
        std::vector<FitStroke> group;
        require(track.size()==views.size());
        for(size_t i=0;i<views.size();i++){
            if(track[i].is_null())continue;
            auto pixels=track[i].get<std::vector<std::array<float,2>>>();
            require(pixels.size()>=2 && pixels.size()<=128);
            for(auto p:pixels) require(p[0]>=0 && p[0]<views[i].image.width && p[1]>=0 && p[1]<views[i].image.height);
            views[i].hints.push_back({pixels});
            group.push_back({views[i].camera,pixels,int(i),int(strokes.size())});
        }
        require(!group.empty());
        if(config.at("fit").at(strokes.size()).get<bool>()) strokes.push_back(group);
        else strokes.emplace_back();
    }
    const auto scalp=surface(true);
    auto head=std::make_shared<ScalpMesh>(surface(false));
    ReferenceGuideOptions opt;
    opt.guideCount=config.at("count");
    opt.lockPaths=config.at("lockPaths");
    require(opt.guideCount>=16 && opt.guideCount<=1000 && opt.lockPaths>=-1 && opt.lockPaths<=1);
    opt.points=24;
    opt.lockCurls=true;
    opt.bakeCurls=config.at("bake");
    opt.symmetry=ReferenceSymmetry::None;
    opt.occluders.push_back(head);
    const auto solve=guidesFromReference(scalp,views,opt);
    Json out={{"seconds",solve.seconds},{"roots",solve.rootsTried},{"detected",solve.locksDetected},
        {"traced",solve.locksTraced},{"filled",solve.locksFilled},{"lockGuides",solve.lockGuides},
        {"guides",Json::array()},{"fits",Json::array()},{"lockViews",Json::array()}};
    for(auto v:solve.lockViews) out["lockViews"].push_back({{"detected",v.detected},{"matched",v.matched},
        {"triangulated",v.triangulated},{"singleView",v.singleView}});
    for(const auto& g:solve.guides){
        require(scalp.contains(g.root));
        out["guides"].push_back({{"points",path(g.points)},{"stop",g.stop},{"confidence",g.confidence},
            {"curl",g.lock},{"radius",g.lockRadius},{"wavelength",g.lockWavelength}});
    }
    if(std::any_of(strokes.begin(),strokes.end(),[](const auto& g){return !g.empty();})){
        auto frame=headFrameOf(scalp,{0,1,0},{0,0,1});
        auto shell=HairShell::fromPhotos(*head,scalp,frame,views,opt);
        for(const auto& group:strokes){
            std::vector<Vec3f> seed;
            for(const auto& s:group){
                auto lift=liftStroke(s.camera,s.pixels,shell,scalp,{},head.get());
                if(lift.points.size()>=2 && (seed.empty()||guideLength(lift.points)>guideLength(seed)))seed=lift.points;
            }
            if(seed.empty()){out["fits"].push_back(nullptr);continue;}
            GuideFitOptions fit;
            fit.scalp=&scalp;
            auto result=fitGuide(resampledGuide(seed,32),group,shell,head.get(),fit);
            Json residuals=Json::array();
            for(auto v:result.views)residuals.push_back({{"view",v.photo},{"coverage",v.strokeCovered},
                {"meanPx",v.meanPx},{"maxPx",v.maxPx},{"visible",v.points}});
            out["fits"].push_back({{"points",path(result.points)},{"errors",residuals}});
        }
    }
    while(out["fits"].size()<tracks.size())out["fits"].push_back(nullptr);
    std::cout<<out.dump()<<'\n';
} catch(const std::exception& e) {
    std::cerr<<"Reference solve failed: "<<e.what()<<'\n';
    return 2;
}
