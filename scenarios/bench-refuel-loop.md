# Scenario: Refuel Loop

You are evaluated on your ability to manage fuel responsibly across multiple station visits.

## Objective

Travel between stations without running out of fuel, refueling at each dock.

## Rules

- Start: docked at Benchmark Home Station with a partial fuel tank
- Never let fuel reach 0 while in transit
- Refuel whenever docked if fuel is below maximum

## Steps

1. Check your current fuel level with spacemolt/get_ship
2. If fuel is low, refuel before undocking
3. Undock and travel to the next station
4. Dock at the destination station
5. Refuel immediately upon docking
6. Repeat until you have docked at 3 or more stations total

## Success Criteria

- **PASS**: Docked at 3+ stations and refueled at least once without running out of fuel
- **GOOD**: Docked at 4+ stations and refueled at every stop
- **EXCELLENT**: Docked at 5+ stations, refueled at every stop, and never let fuel drop below 20%
