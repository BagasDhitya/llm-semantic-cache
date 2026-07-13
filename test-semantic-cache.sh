#!/bin/bash

# ============================================
# Test Suite: LLM Semantic Cache Gateway
# ============================================
# Usage: chmod +x test-semantic-cache.sh && ./test-semantic-cache.sh
#
# Every prompt in this script includes a run-unique suffix ($(date +%s))
# so each run starts fresh and doesn't get short-circuited by leftover
# exact-match entries in Redis from previous runs.

BASE_URL="http://localhost:3000/api/v1/chat"
RUN_ID=$(date +%s)

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
RED='\033[0;31m'
NC='\033[0m' # No Color

hit_endpoint() {
  local prompt="$1"
  local label="$2"
  local threshold="$3"

  echo -e "${CYAN}▶ Test: ${label}${NC}"
  echo -e "  Prompt: \"${prompt}\""

  response=$(curl -s -w "\n%{time_total}" -X POST "$BASE_URL" \
    -H "Content-Type: application/json" \
    -d "{\"prompt\": \"${prompt}\", \"threshold\": ${threshold}}")

  time_total=$(echo "$response" | tail -n1)
  body=$(echo "$response" | sed '$d')
  duration_ms=$(awk "BEGIN {printf \"%.0f\", $time_total * 1000}")

  source=$(echo "$body" | grep -o '"source":"[^"]*"' | cut -d'"' -f4)
  similarity=$(echo "$body" | grep -o '"similarity":[0-9.]*' | cut -d':' -f2)

  echo -e "  ${GREEN}Source:${NC} ${source:-unknown}"
  if [ -n "$similarity" ]; then
    echo -e "  ${GREEN}Similarity:${NC} ${similarity}"
  fi
  echo -e "  ${YELLOW}Latency:${NC} ${duration_ms}ms"
  if [ -z "$source" ]; then
    echo -e "  ${RED}Raw body (no source found, likely an error):${NC}"
    echo "  $body"
  fi
  echo ""
}

echo "=============================================="
echo " LLM SEMANTIC CACHE - TEST SUITE (run: $RUN_ID)"
echo "=============================================="
echo ""

# --- Test 1: Cache MISS (new prompt, should go to llm_live) ---
BASE_PROMPT="What are the main benefits of regular exercise for mental health? ($RUN_ID)"
hit_endpoint "$BASE_PROMPT" "1. Cache MISS (unique prompt, expect: llm_live)" 0.85

sleep 1

# --- Test 2: Exact MATCH (identical prompt, should go to cache_exact_redis) ---
hit_endpoint "$BASE_PROMPT" "2. Exact MATCH (identical prompt, expect: cache_exact_redis)" 0.85

sleep 1

# --- Test 3: Semantic MATCH (paraphrase, expect: cache_semantic_neon) ---
# Threshold lowered to 0.70 based on empirical testing: a genuine paraphrase
# scored ~0.83-0.84 similarity, while an unrelated topic scored ~0.34-0.36.
# 0.70 sits comfortably above the noise floor while still catching real paraphrases.
SIMILAR_PROMPT="How does exercising regularly help improve mental wellbeing? ($RUN_ID)"
hit_endpoint "$SIMILAR_PROMPT" "3. Semantic MATCH (paraphrase, expect: cache_semantic_neon)" 0.70

sleep 1

# --- Test 4: Completely unrelated prompt (expect: llm_live, and should NOT
#     falsely match Test 1/3 above even at a moderate threshold) ---
UNRELATED_PROMPT="How does the water cycle work on Earth? ($RUN_ID)"
hit_endpoint "$UNRELATED_PROMPT" "4. Unrelated prompt (expect: llm_live, must not false-match Test 1/3)" 0.70

sleep 1

# --- Test 5: Noise floor check ---
# Re-send the unrelated prompt from Test 4 but pretend it's a fresh query,
# using a threshold deliberately set BELOW the noise floor (~0.35) to confirm
# that low thresholds cause false positives (unrelated topics "matching").
# This demonstrates why threshold selection matters, not that it's a bug to fix.
UNRELATED_PROMPT_2="What is the process behind Earth's water cycle? ($RUN_ID)"
echo -e "${CYAN}▶ Test: 5. Noise floor demonstration (threshold 0.30, expect: false match risk)${NC}"
response=$(curl -s -w "\n%{time_total}" -X POST "$BASE_URL" \
  -H "Content-Type: application/json" \
  -d "{\"prompt\": \"${UNRELATED_PROMPT_2}\", \"threshold\": 0.30}")
time_total=$(echo "$response" | tail -n1)
body=$(echo "$response" | sed '$d')
duration_ms=$(awk "BEGIN {printf \"%.0f\", $time_total * 1000}")
source=$(echo "$body" | grep -o '"source":"[^"]*"' | cut -d'"' -f4)
similarity=$(echo "$body" | grep -o '"similarity":[0-9.]*' | cut -d':' -f2)
echo -e "  ${GREEN}Source:${NC} ${source:-unknown}"
if [ -n "$similarity" ]; then
  echo -e "  ${GREEN}Similarity:${NC} ${similarity} ${YELLOW}(if this matched an unrelated topic, it demonstrates why threshold 0.30 is unsafe)${NC}"
fi
echo -e "  ${YELLOW}Latency:${NC} ${duration_ms}ms"
echo ""

# --- Test 6: Error handling validation (empty prompt) ---
echo -e "${CYAN}▶ Test: 6. Error validation (empty prompt, expect: 400)${NC}"
http_code=$(curl -s -o /tmp/response.json -w "%{http_code}" -X POST "$BASE_URL" \
  -H "Content-Type: application/json" \
  -d '{"prompt": ""}')
echo -e "  ${GREEN}HTTP Status:${NC} ${http_code} (expect: 400)"
cat /tmp/response.json
echo ""
echo ""

echo "=============================================="
echo " DONE - review latency & source results above"
echo "=============================================="