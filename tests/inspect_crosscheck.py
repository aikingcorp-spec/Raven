#!/usr/bin/env python3
"""Offline unit checks for the optional cross-detector report, no CLI install needed."""
import importlib.util
from pathlib import Path
spec=importlib.util.spec_from_file_location("cc",Path(__file__).resolve().parents[1]/"scripts/crosscheck-cuts.py")
cc=importlib.util.module_from_spec(spec);spec.loader.exec_module(cc)
rr={"schema":"rav.inspect.v1","frames":100,"fps":{"num":25,"den":1},"duration_s":4.,"clock":{"non_uniform_intervals":False},
    "cuts":[{"frame":12},{"frame":14},{"frame":50}]}
hf={"ok":True,"fps":25,"start":0.,"end":4.,"cuts":[{"frame":13},{"frame":14},{"frame":70}]}
r=cc.compare(rr,hf,0);assert r["agreement"]==[{"raven":14,"hyperframes":14}]
r=cc.compare(rr,hf,1);assert r["agreement"]==[{"raven":12,"hyperframes":13},{"raven":14,"hyperframes":14}]
assert [i["first_frame"] for i in r["review"]]==[50,70]
for bad in [{"fps":24},{"start":.5},{"end":3.4},{"cuts":[{"frame":8},{"frame":8}]},{"cuts":[{"frame":100}]}]:
    try:cc.compare(rr,{**hf,**bad},0)
    except ValueError:pass
    else:raise AssertionError(bad)
try:cc.compare({**rr,"clock":{"non_uniform_intervals":True}},hf,0)
except ValueError:pass
else:raise AssertionError("VFR should not be coerced into CFR indices")
print("crosscheck: exact-first pairing, strict clocks, whole-source extent and frame range passed")
