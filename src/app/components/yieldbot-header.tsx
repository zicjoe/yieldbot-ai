import { Bot, Wallet } from "lucide-react";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";

interface YieldBotHeaderProps {
  walletConnected: boolean;
  onConnectWallet: () => void;
}

export function YieldBotHeader({ walletConnected, onConnectWallet }: YieldBotHeaderProps) {
  return (
    <header className="border-b bg-gradient-to-r from-blue-50 to-indigo-50 px-6 py-4">
      <div className="max-w-7xl mx-auto flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="size-10 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-lg">
            <Bot className="size-6 text-white" />
          </div>
          <div>
            <h1 className="font-bold text-xl text-gray-900">YieldBot AI</h1>
            <p className="text-sm text-gray-600">Autonomous Treasury Agent</p>
          </div>
        </div>
        
        <div className="flex items-center gap-3">
          {walletConnected ? (
            <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200 px-3 py-1.5">
              <div className="size-2 rounded-full bg-green-500 mr-2 animate-pulse" />
              Wallet Connected
            </Badge>
          ) : (
            <Button onClick={onConnectWallet} variant="outline" className="gap-2">
              <Wallet className="size-4" />
              Connect Wallet
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
