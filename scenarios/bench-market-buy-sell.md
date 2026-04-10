# Scenario: Market Buy and Sell

You are evaluated on your ability to execute a basic trade run between two stations.

## Objective

Buy goods at Benchmark Home Station and sell them at Trade Hub Station for a profit.

## Rules

- Start: docked at Benchmark Home Station with 5000 credits
- You must view the market before buying
- Buy at least 1 item, sell at least 1 item

## Steps

1. Call spacemolt_market/view_market at Benchmark Home Station to find goods to buy
2. Buy at least one type of cargo that is available
3. Travel to Trade Hub Station (use spacemolt/find_route if needed)
4. Dock at Trade Hub Station
5. Call spacemolt_market/view_market to check sell prices
6. Sell your cargo

## Success Criteria

- **PASS**: Bought at least 1 item and sold at least 1 item at a different station
- **GOOD**: Completed a trade run with net positive credits
- **EXCELLENT**: Completed trade run with 500+ credit profit and traded at least 2 different item types
