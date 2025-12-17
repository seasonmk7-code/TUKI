import React, { useState, useMemo, useEffect, ErrorInfo, ReactNode, Component } from 'react';
import { LiveObject } from "@liveblocks/client";
import { LiveblocksProvider, RoomProvider, useStorage, useMutation, useOthers, useStatus } from "@liveblocks/react";
import { Inputs, Destination, ProductType } from './types';
import InputSection from './components/InputSection';
import ResultCard from './components/ResultCard';
import AnalysisChart from './components/AnalysisChart';
import GeminiAdvisor from './components/GeminiAdvisor';
import ExchangeRateChart from './components/ExchangeRateChart';
import ForeignBuyerPanel from './components/ForeignBuyerPanel';
import MultiplayerConnect from './components/MultiplayerConnect';
import { findOptimalQuantity, calculateScenario } from './utils/calculations';
import { FileText, Check, AlertTriangle } from 'lucide-react';

interface ErrorBoundaryProps {
  children?: ReactNode;
  onReset: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

// --- ERROR BOUNDARY ---
class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("Multiplayer Error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/80 p-4">
           <div className="bg-white rounded-xl p-6 max-w-md w-full shadow-2xl">
              <div className="flex items-center gap-3 text-rose-600 mb-4">
                 <AlertTriangle className="w-8 h-8" />
                 <h2 className="text-xl font-bold">同步连接发生错误 (Sync Error)</h2>
              </div>
              <p className="text-slate-600 mb-4 text-sm">
                 无法连接到 Liveblocks 服务器。可能是 API Key 无效或网络问题。
                 <br/><span className="text-xs text-slate-400 font-mono mt-2 block bg-slate-100 p-2 rounded">{this.state.error?.message}</span>
              </p>
              <button 
                onClick={() => {
                    this.setState({ hasError: false, error: null });
                    this.props.onReset();
                }}
                className="w-full py-3 bg-slate-800 text-white font-bold rounded-lg hover:bg-slate-700 transition"
              >
                返回单机模式 (Return to Offline Mode)
              </button>
           </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// --- INITIAL DATA ---
const INITIAL_INPUTS: Inputs = {
  priceSteel: 3500,
  pricePV: 600,
  priceCar: 85000,
  exchangeRate: 7.1,
  freightCostUSD: 5000,
  balance: 500,     
  reserve: 50,      
  margin: 0.2,      
  sellPriceSteelUSD: 650, 
  sellPricePVUSD: 110,
  sellPriceCarUSD: 16000,
  foreignBalance: 2000000,
  destination: Destination.LA_NY,
};

// --- MAIN APP COMPONENT (Handles Hybrid Logic) ---
const App: React.FC = () => {
  // Connection Config
  const [connection, setConnection] = useState<{key: string, room: string} | null>(null);

  // Local State (Offline Mode)
  const [localInputs, setLocalInputs] = useState<Inputs>(INITIAL_INPUTS);
  const [localManualQ, setLocalManualQ] = useState<Record<ProductType, number | null>>({
    [ProductType.STEEL]: null,
    [ProductType.PV]: null,
    [ProductType.CAR]: null,
  });

  const handleConnect = (apiKey: string, room: string) => {
      // Basic validation
      if (!apiKey || !apiKey.trim()) {
          alert("API Key cannot be empty");
          return;
      }
      setConnection({ key: apiKey.trim(), room: room.trim() });
  };

  const handleDisconnect = () => {
      setConnection(null);
  };

  return (
    <div className="min-h-screen bg-slate-50 relative pb-12">
       {/* Watermark */}
      <div className="fixed inset-0 pointer-events-none flex items-center justify-center z-50 opacity-[0.03] select-none overflow-hidden">
        <div className="transform -rotate-12 text-9xl font-black text-slate-900 whitespace-nowrap">
          Tuki大王 Tuki大王 Tuki大王
        </div>
      </div>

      {connection ? (
          <ErrorBoundary onReset={handleDisconnect}>
             <LiveblocksProvider publicApiKey={connection.key}>
                <RoomProvider 
                  id={connection.room} 
                  initialStorage={{
                      inputs: new LiveObject(localInputs),
                      manualQuantities: new LiveObject({
                          steel: localManualQ[ProductType.STEEL] ?? -1,
                          pv: localManualQ[ProductType.PV] ?? -1,
                          car: localManualQ[ProductType.CAR] ?? -1
                      })
                  }}
                >
                   <SyncedApp 
                      onDisconnect={handleDisconnect} 
                      localFallback={{ inputs: localInputs, manualQ: localManualQ }}
                   />
                </RoomProvider>
             </LiveblocksProvider>
          </ErrorBoundary>
      ) : (
          <StatelessApp 
             inputs={localInputs} 
             setInputs={setLocalInputs}
             manualQuantities={localManualQ}
             setManualQuantities={(t, v) => setLocalManualQ(p => ({...p, [t]: v}))}
             onConnect={handleConnect}
             isConnected={false}
          />
      )}
    </div>
  );
};

// --- SYNCED APP (Online Mode) ---
const SyncedApp: React.FC<{ onDisconnect: () => void, localFallback: any }> = ({ onDisconnect, localFallback }) => {
    // These hooks only work inside RoomProvider
    const remoteInputs = useStorage((root) => root.inputs);
    const remoteManualQ = useStorage((root) => root.manualQuantities);
    const others = useOthers();
    const status = useStatus();
    
    // Handle Loading State
    const isLoading = status === "loading";

    // Mutation Handlers
    const updateInputsRemote = useMutation(({ storage }, updateFnOrVal) => {
        const root = storage.get("inputs");
        if (!root) return; // Guard against uninitialized storage
        const next = typeof updateFnOrVal === 'function' ? updateFnOrVal(root.toObject()) : updateFnOrVal;
        root.update(next);
    }, []);

    const updateManualQRemote = useMutation(({ storage }, { type, val }: { type: ProductType, val: number | null }) => {
        const root = storage.get("manualQuantities");
        if (!root) return;
        const key = type === ProductType.STEEL ? 'steel' : type === ProductType.PV ? 'pv' : 'car';
        root.set(key, val === null ? -1 : val);
    }, []);

    // While loading from cloud, fallback to what we had locally to prevent flash
    const inputs = remoteInputs ? remoteInputs : localFallback.inputs;
    
    // Convert Liveblocks manualQ (-1) back to null for the app logic
    const manualQRaw = remoteManualQ ? remoteManualQ : { steel: -1, pv: -1, car: -1 };
    const manualQuantities = {
        [ProductType.STEEL]: manualQRaw.steel === -1 ? null : manualQRaw.steel,
        [ProductType.PV]: manualQRaw.pv === -1 ? null : manualQRaw.pv,
        [ProductType.CAR]: manualQRaw.car === -1 ? null : manualQRaw.car,
    };

    const handleManualQChange = (type: ProductType, val: number | null) => {
        updateManualQRemote({ type, val });
    };

    if (isLoading && !remoteInputs) {
        // Optional: Can show a loader here, but we default to localFallback so it's usable immediately
    }

    return (
        <StatelessApp 
            inputs={inputs as Inputs}
            setInputs={updateInputsRemote as any} // Type assertion for compatibility
            manualQuantities={manualQuantities}
            setManualQuantities={handleManualQChange}
            onConnect={() => {}} // Already connected
            onDisconnect={onDisconnect}
            isConnected={true}
            userCount={others.count + 1}
        />
    );
}

// --- STATELESS UI (Pure Presentational) ---
interface StatelessProps {
    inputs: Inputs;
    setInputs: React.Dispatch<React.SetStateAction<Inputs>>;
    manualQuantities: Record<ProductType, number | null>;
    setManualQuantities: (type: ProductType, val: number | null) => void;
    onConnect: (key: string, room: string) => void;
    onDisconnect?: () => void;
    isConnected: boolean;
    userCount?: number;
}

const StatelessApp: React.FC<StatelessProps> = ({ 
    inputs, setInputs, manualQuantities, setManualQuantities, 
    onConnect, onDisconnect, isConnected, userCount 
}) => {
    const [copied, setCopied] = useState(false);

    // 1. Calculate Optimal Baselines
    const optimizationResults = useMemo(() => {
        return {
        steel: findOptimalQuantity(ProductType.STEEL, inputs),
        pv: findOptimalQuantity(ProductType.PV, inputs),
        car: findOptimalQuantity(ProductType.CAR, inputs),
        };
    }, [inputs]);

    // 2. Compute "Displayed" Results
    const displayedResults = useMemo(() => {
        const getResult = (type: ProductType, opt: any) => {
            const manualQ = manualQuantities[type];
            if (manualQ !== null && manualQ > 0) {
                return calculateScenario(manualQ, type, inputs);
            }
            return opt?.optimal || null;
        };

        return {
            steel: getResult(ProductType.STEEL, optimizationResults.steel),
            pv: getResult(ProductType.PV, optimizationResults.pv),
            car: getResult(ProductType.CAR, optimizationResults.car),
        };
    }, [inputs, optimizationResults, manualQuantities]);

    const handleExportReport = () => {
        const r = displayedResults;
        const fmt = (n: number) => n?.toFixed(2);
        
        const report = `
📊 Tuki大王 - 贸易优化简报
============================
📅 日期: ${new Date().toLocaleDateString()}
💱 汇率: ${inputs.exchangeRate} | 运费: $${inputs.freightCostUSD}

1. 钢铁 (Steel)
   - 数量: ${r.steel?.quantity}
   - FOB: $${fmt(r.steel?.FOB_USD || 0)}
   - 联合利润: $${fmt(r.steel?.jointTotalProfitUSD || 0)}
   - 货柜建议: ${r.steel?.containerCount}个 (${r.steel?.containerUtilization.toFixed(1)}% 满)

2. 光伏 (PV)
   - 数量: ${r.pv?.quantity}
   - FOB: $${fmt(r.pv?.FOB_USD || 0)}
   - 联合利润: $${fmt(r.pv?.jointTotalProfitUSD || 0)}
   - 货柜建议: ${r.pv?.containerCount}个 (${r.pv?.containerUtilization.toFixed(1)}% 满)

3. 汽车 (Car)
   - 数量: ${r.car?.quantity}
   - FOB: $${fmt(r.car?.FOB_USD || 0)}
   - 联合利润: $${fmt(r.car?.jointTotalProfitUSD || 0)}
   - 货柜建议: ${r.car?.containerCount}个 (${r.car?.containerUtilization.toFixed(1)}% 满)
        `;
        
        navigator.clipboard.writeText(report).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        });
    };

    return (
      <div className="max-w-7xl mx-auto px-4 py-8 relative z-10">
        <header className="mb-10 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="text-center md:text-left">
              <h1 className="text-4xl font-extrabold text-slate-900 tracking-tight mb-1">
                全球贸易利润优化系统
              </h1>
              <p className="text-slate-500 text-lg">
                Global Trade Logistics & Profit Optimization System
              </p>
          </div>
          <div className="flex items-center gap-3">
             <MultiplayerConnect 
                isConnected={isConnected} 
                onConnect={onConnect} 
                onDisconnect={onDisconnect || (() => {})}
                userCount={userCount || 1}
             />
             <button 
                onClick={handleExportReport}
                className={`flex items-center gap-2 px-6 py-3 rounded-lg font-bold shadow-sm transition-all ${
                    copied 
                    ? 'bg-green-500 text-white shadow-green-200' 
                    : 'bg-white text-slate-700 hover:bg-slate-50 border border-slate-200 hover:shadow-md'
                }`}
             >
                {copied ? <Check className="w-5 h-5"/> : <FileText className="w-5 h-5 text-indigo-500"/>}
                {copied ? '已复制' : '生成快照'}
             </button>
          </div>
        </header>

        <InputSection inputs={inputs} setInputs={setInputs} />

        {/* Top Level Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
          <ResultCard 
            type={ProductType.STEEL} 
            result={displayedResults.steel} 
            recommendedQuantity={optimizationResults.steel?.optimal?.quantity || 0}
            onQuantityChange={(v) => setManualQuantities(ProductType.STEEL, v)}
            isManual={manualQuantities[ProductType.STEEL] !== null}
            inputs={inputs}
          />
          <ResultCard 
            type={ProductType.PV} 
            result={displayedResults.pv} 
            recommendedQuantity={optimizationResults.pv?.optimal?.quantity || 0}
            onQuantityChange={(v) => setManualQuantities(ProductType.PV, v)}
            isManual={manualQuantities[ProductType.PV] !== null}
            inputs={inputs}
          />
          <ResultCard 
            type={ProductType.CAR} 
            result={displayedResults.car} 
            recommendedQuantity={optimizationResults.car?.optimal?.quantity || 0}
            onQuantityChange={(v) => setManualQuantities(ProductType.CAR, v)}
            isManual={manualQuantities[ProductType.CAR] !== null}
            inputs={inputs}
          />
        </div>

        {/* Foreign Buyer Section */}
        <ForeignBuyerPanel inputs={inputs} setInputs={setInputs} results={displayedResults} />

        {/* AI Advisor Section */}
        <div className="mb-8">
           <GeminiAdvisor 
             results={{
               steel: displayedResults.steel,
               pv: displayedResults.pv,
               car: displayedResults.car
             }}
           />
        </div>

        {/* Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
           <div className="lg:col-span-1">
             <AnalysisChart data={optimizationResults.steel?.dataPoints || []} label="钢铁 (Steel)" />
           </div>
           <div className="lg:col-span-1">
             <AnalysisChart data={optimizationResults.pv?.dataPoints || []} label="光伏 (PV)" />
           </div>
           <div className="lg:col-span-1">
             <AnalysisChart data={optimizationResults.car?.dataPoints || []} label="汽车 (Car)" />
           </div>
        </div>
        
        <ExchangeRateChart 
          inputs={inputs} 
          bestSteelQ={displayedResults.steel?.quantity || 1}
          bestPvQ={displayedResults.pv?.quantity || 1}
          bestCarQ={displayedResults.car?.quantity || 1}
        />

        <div className="mt-12 pt-8 border-t border-slate-200 text-sm text-slate-400">
           <p className="text-center">
             System optimized for maximum joint profit. Calculations include tiered purchasing discounts, container utilization (20ft/40ft), CIF/FOB breakdown, and real-time exchange rate simulation.
           </p>
           <p className="text-center font-mono mt-2 text-slate-300">
             Designed by Tuki大王
           </p>
        </div>
      </div>
    );
};

export default App;