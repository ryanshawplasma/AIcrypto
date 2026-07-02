export interface AISignal {
  id: number;
  ticker: string;
  isTop100: boolean;
  catalyst: "listing" | "news" | "social_hype";
  sentiment: "bullish" | "bearish" | "neutral";
  confidence: number;
  sarcasmDetected: boolean;
  extractedTextSummary: string;
  handle: string | null;
  sourceText: string;
  timestamp: string;
}

export interface PriceEntry {
  symbol: string;
  price: number | null;
  change_24h: number | null;
  volume_24h: number | null;
  rank: number | null;
}

export interface HypeStats {
  ticker: string;
  total_mentions_60m: number;
  velocity_per_min: number;
  acceleration: number;
  is_decaying: boolean;
  is_pumping: boolean;
}

export interface OpenPosition {
  id: number;
  ticker: string;
  entry_price: number;
  current_price: number;
  quantity: number;
  allocated_usd: number;
  stop_loss_price: number;
  take_profit_price: number | null;
  is_manual: boolean;
  unrealized_pnl: number;
  opened_at: string | null;
}

export interface ClosedTrade {
  id: number;
  ticker: string;
  entry_price: number;
  close_price: number | null;
  pnl_usd: number;
  close_reason: string | null;
  closed_at: string | null;
}

export interface Portfolio {
  virtual_balance: number;
  unrealized_pnl: number;
  realized_pnl: number;
  net_pnl: number;
  open_positions: OpenPosition[];
  closed_trades: ClosedTrade[];
}

export interface Influencer {
  handle: string;
  platform: string;
  total_calls: number;
  correct_calls: number;
  accuracy_score: number;
  avg_price_change_pct: number;
  last_ticker: string | null;
  last_called_at: string | null;
}

export interface WhaleHolder {
  rank: number;
  address: string;
  label: string;
  pct: number;
  change_24h_pct: number;
}

export interface WhaleStat {
  symbol: string;
  rank: number;
  concentration_index: number;
  status: "accumulating" | "distributing" | "neutral";
  net_flow_24h_pct: number;
  top10_pct: number;
  holders: WhaleHolder[];
  updated_at: string;
}

export interface WSEvent {
  topic: string;
  data: unknown;
}

export type Theme = "cyberpunk" | "synthwave" | "quantum" | "daylight";

export type PortfolioType = "paper" | "cex_api" | "on_chain_address";

export interface PortfolioEntity {
  id: number;
  name: string;
  type: PortfolioType;
  credentials: Record<string, string>;
  current_value_usd: number;
  ai_trading_enabled: boolean;
  created_at: string | null;
  updated_at: string | null;
}

export interface MarketRegime {
  regime: "BULL_TREND" | "BEAR_TREND" | "SIDEWAYS_ACCUMULATION";
  btc_adx: number;
  btc_di_plus: number;
  btc_di_minus: number;
  btc_bb_width: number;
  btc_atr: number;
  eth_adx: number;
  eth_di_plus: number;
  eth_di_minus: number;
  trailing_stop_multiplier: number;
  updated_at: string | null;
}

export interface StrategyRecord {
  id: number;
  name: string;
  raw_text: string;
  compiled_json: string;   // JSON string — parse to CompiledStrategy
  is_active: boolean;
  created_at: string | null;
}

export interface CompiledStrategyTrigger {
  tickers: string[];
  catalysts: string[];
  sentiment: string;
  min_confidence: number;
  math_conditions: {
    indicator: string;
    operator: string;
    value: number;
    description: string;
  }[];
}

export interface CompiledStrategy {
  name: string;
  triggers: CompiledStrategyTrigger;
  execution: {
    action: string;
    usd_amount: number;
    stop_loss_pct: number;
    take_profit_pct: number | null;
  };
  risk: {
    max_simultaneous_positions: number;
  };
}

export interface ArbitrageOpportunity {
  id: string;
  type: "spatial" | "triangular";
  pair: string;
  ticker: string;
  buy_exchange: string;
  sell_exchange: string;
  buy_price: number;
  sell_price: number;
  gross_profit_pct: number;
  net_profit_pct: number;
  fees_pct: number;
  transfer_cost_pct: number;
  path: string[];
  detected_at: string;
}

export interface ArbitrageState {
  opportunities: ArbitrageOpportunity[];
  arb_map: Record<string, number>;   // ticker → max net profit %
}

export interface OptionsContract {
  instrument_name: string;
  currency: string;
  strike: number;
  expiry: string;
  type: "call" | "put";
  bid: number;
  ask: number;
  mark_price: number;
  iv: number;
  open_interest: number;
  volume_24h: number;
  delta: number;
  gamma: number;
  vega: number;
  theta: number;
  underlying_price: number | null;
}

export interface MaxPainStrike {
  strike: number;
  total_pain: number;
  normalized: number;
  calls_oi: number;
  puts_oi: number;
}

export interface MaxPain {
  expiry: string;
  max_pain_price: number;
  strikes_data: MaxPainStrike[];
}

export interface PortfolioHolding {
  id: number;
  portfolio_id: number;
  ticker: string;
  quantity: number;
  avg_entry_price: number | null;
  current_price: number | null;
  usd_value: number | null;
  cost_basis_usd: number | null;
  unrealized_pnl: number | null;
  roi_pct: number | null;
  last_synced_at: string | null;
}
