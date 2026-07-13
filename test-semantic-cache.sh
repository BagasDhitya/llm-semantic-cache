#!/bin/bash

# ============================================
# Test Suite: LLM Semantic Cache Gateway
# ============================================
# Usage: chmod +x test-semantic-cache.sh && ./test-semantic-cache.sh

BASE_URL="http://localhost:3000/api/v1/chat"
THRESHOLD=0.85

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Function to hit the endpoint and measure response time
# Uses curl's built-in timing (-w "%{time_total}") instead of `date +%N`,
# because macOS's BSD `date` does not support nanoseconds (%N).
hit_endpoint() {
  local prompt="$1"
  local label="$2"

  echo -e "${CYAN}▶ Test: ${label}${NC}"
  echo -e "  Prompt: \"${prompt}\""

  response=$(curl -s -w "\n%{time_total}" -X POST "$BASE_URL" \
    -H "Content-Type: application/json" \
    -d "{\"prompt\": \"${prompt}\", \"threshold\": ${THRESHOLD}}")

  # Last line = time_total (in seconds), everything before = JSON body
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
echo " LLM SEMANTIC CACHE - TEST SUITE"
echo "=============================================="
echo ""

# --- Test 1: Cache MISS (new prompt, should go to llm_live) ---
UNIQUE_PROMPT="Explain the process of photosynthesis in plants for high school level $(date +%s)"
hit_endpoint "$UNIQUE_PROMPT" "1. Cache MISS (unique prompt, expect: llm_live)"

sleep 1

# --- Test 2: Exact MATCH (identical prompt, should go to cache_exact_redis) ---
hit_endpoint "$UNIQUE_PROMPT" "2. Exact MATCH (identical prompt, expect: cache_exact_redis)"

sleep 1

# --- Test 3: Semantic MATCH (different wording, same meaning, expect: cache_semantic_neon) ---
SIMILAR_PROMPT="Can you explain how photosynthesis works in plants for a high schooler?"
hit_endpoint "$SIMILAR_PROMPT" "3. Semantic MATCH (paraphrase, expect: cache_semantic_neon)"

sleep 1

# --- Test 4: Completely unrelated prompt (expect: llm_live again) ---
UNRELATED_PROMPT="Recipe for making beef rendang, Padang style $(date +%s)"
hit_endpoint "$UNRELATED_PROMPT" "4. Unrelated prompt (expect: llm_live)"

sleep 1

# --- Test 5: Strict threshold (0.98) on a prompt that previously got a semantic match ---
echo -e "${CYAN}▶ Test: 5. Strict threshold (0.98) on a previously semantic-matched prompt${NC}"
response=$(curl -s -w "\n%{time_total}" -X POST "$BASE_URL" \
  -H "Content-Type: application/json" \
  -d "{\"prompt\": \"${SIMILAR_PROMPT}\", \"threshold\": 0.98}")
time_total=$(echo "$response" | tail -n1)
body=$(echo "$response" | sed '$d')
duration_ms=$(awk "BEGIN {printf \"%.0f\", $time_total * 1000}")
source=$(echo "$body" | grep -o '"source":"[^"]*"' | cut -d'"' -f4)
echo -e "  ${GREEN}Source:${NC} ${source:-unknown} (higher threshold = stricter matching; likely still hits exact redis cache from Test 3)"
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
