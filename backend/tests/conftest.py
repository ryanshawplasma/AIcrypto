"""
Pytest configuration for the backend test suite.
Adds the backend/ directory to sys.path so imports like
`from services.risk_shield import ...` resolve correctly.
"""
import sys
import os

# Ensure backend/ is on the path (tests run from repo root or tests/ dir)
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)
