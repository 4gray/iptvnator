#!/usr/bin/env bash
# Writes superseded=true to GITHUB_OUTPUT when master has moved past GITHUB_SHA.
# ci.yml runs it last in both prerequisite jobs of the unit suite and the
# journeys, so the later of the two always asks right before those jobs start.
# A failed lookup reports nothing, which runs every check.
set -euo pipefail

head="$(git ls-remote origin refs/heads/master | cut -f1)" || head=""
if [ -z "$head" ]; then
    echo "::warning::Could not read the master head; running every check."
elif [ "$head" != "$GITHUB_SHA" ]; then
    echo "superseded=true" >> "$GITHUB_OUTPUT"
    echo "::notice::master moved on to $head; its run covers the unit suite and the performance journeys."
fi
