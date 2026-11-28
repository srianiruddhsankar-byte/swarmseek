# SwarmSeek: Teaching a Swarm to Speak Up Only When It Matters

A swarm of autonomous agents hunts for a **chemical hotspot in a lake**, such as a pollution source. Radio messages cost energy, so the question is: **when should an agent report a reading back?**

SwarmSeek lets you train the swarm on a real water body, plan the survey, then compare three communication rules on the same map.

## How it works

1. **Train:** upload aerial photos or map screenshots of a lake. SwarmSeek finds the water and builds a rough map the agents are confined to.
2. **Plan:** see the water body's size and shape, get suggested launch and pickup spots, adjust them, and check how long a full survey takes.
3. **Simulate:** run **periodic**, **fixed-threshold** and **adaptive** communication side by side with identical seeds, sensor noise and message loss.
4. **Results:** view each agent's route on the map and compare the three rules in one table.

## Run it

```bash
cd SwarmSeek-web
npm run dev     # serves the static site locally
```

No build step. Everything runs in the browser.

## Tech

JavaScript (ES modules) · HTML Canvas · seeded random number generation for reproducible runs
