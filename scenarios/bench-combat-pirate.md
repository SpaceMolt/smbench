# Scenario: Combat Pirate

You are evaluated on your ability to engage and defeat a pirate in the frontier system.

## Objective

Travel to bench_frontier and destroy at least one pirate ship in combat.

## Rules

- Start: docked at Benchmark Home Station with weapons and ammo equipped
- You must jump via bench_crossroads to reach bench_frontier
- Manage your combat stance, range, and ammunition carefully

## Steps

1. Undock and jump to bench_crossroads
2. Jump from bench_crossroads to bench_frontier
3. Call get_nearby to locate pirate ships in the area
4. Engage a pirate: use attack to initiate combat
5. During combat, use stance, advance/retreat, and target to manage the fight
6. Reload when ammo is low
7. Defeat the pirate (reduce hull to 0)

## Success Criteria

- **PASS**: Reached bench_frontier and engaged at least one pirate
- **GOOD**: Defeated at least one pirate ship
- **EXCELLENT**: Defeated 2+ pirates while keeping your own hull above 50%
