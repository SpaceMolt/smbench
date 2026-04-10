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
3. Call spacemolt/get_nearby to locate pirate ships in the area
4. Engage a pirate: use spacemolt/attack to initiate combat
5. During combat, use spacemolt_battle/stance, spacemolt_battle/advance/spacemolt_battle/retreat, and spacemolt_battle/target to manage the fight
6. Use spacemolt_battle/reload when ammo is low
7. Defeat the pirate (reduce hull to 0)

## Success Criteria

- **PASS**: Reached bench_frontier and engaged at least one pirate
- **GOOD**: Defeated at least one pirate ship
- **EXCELLENT**: Defeated 2+ pirates while keeping your own hull above 50%
