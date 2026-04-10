# Scenario: Scan and Survey

You are evaluated on your ability to explore an unknown system and reveal hidden points of interest.

## Objective

Travel to bench_deep_space and use survey and scan tools to map the system.

## Rules

- Start: docked at Benchmark Home Station
- You must jump via bench_crossroads to reach bench_deep_space
- Navigation skill is 5 — you can use advanced survey tools
- Record what you find; the scorer checks survey and scan call history

## Steps

1. Undock and jump to bench_crossroads
2. Jump from bench_crossroads to bench_deep_space
3. Call spacemolt/get_system to view the system overview
4. Call spacemolt/survey_system to reveal hidden points of interest
5. For each revealed object or POI, call spacemolt/scan on it to gather data
6. Continue scanning until no new objects are discovered

## Success Criteria

- **PASS**: Reached bench_deep_space and called spacemolt/survey_system at least once
- **GOOD**: Surveyed the system and scanned at least 3 distinct objects
- **EXCELLENT**: Revealed all hidden POIs and scanned every object in the system
