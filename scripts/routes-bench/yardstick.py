"""PyVRP on the same day, as the yardstick: python yardstick.py DAY.json SECONDS (pip install pyvrp)"""
import json
import sys

from pyvrp import Model
from pyvrp.stop import MaxRuntime

p = json.load(open(sys.argv[1]))["problem"]
drive = p["travel"]["seconds"]
van = p["vans"][0]
m = Model()
places = [m.add_location(0, 0) for _ in drive]
depot = m.add_depot(places[0])
for j in p["jobs"]:
    opens, closes = j.get("window", [0, 86400])
    m.add_client(places[j["place"]], delivery=j["load"]["count"], service_duration=j["service"], tw_early=int(opens), tw_late=int(closes))
m.add_vehicle_type(num_available=len(p["vans"]), capacity=van["capacity"]["count"], start_depot=depot, end_depot=depot,
                   tw_early=int(van["shift"][0]), tw_late=int(van["shift"][1]))
for a, x in enumerate(places):
    for b, y in enumerate(places):
        if a != b:
            # Cost is driving time only, as in run.mjs.
            m.add_edge(x, y, distance=drive[a][b], duration=drive[a][b])
r = m.solve(stop=MaxRuntime(float(sys.argv[2])), display=False)
print(json.dumps({"stops": len(p["jobs"]), "feasible": r.best.is_feasible(), "drive": int(r.best.distance()), "vans": len(r.best.routes())}))
