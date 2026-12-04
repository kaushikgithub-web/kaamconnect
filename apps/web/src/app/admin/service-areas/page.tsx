"use client";

import React, { useState } from "react";
import {
  MapPin,
  Plus,
  CheckCircle2,
  Power,
  Search,
} from "lucide-react";
import { CITY_HUBS } from "@/lib/constants";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";

export default function AdminServiceAreasPage() {
  const [hubs, setHubs] = useState(CITY_HUBS);
  const [newCityName, setNewCityName] = useState("");
  const [newCityState, setNewCityState] = useState("");
  const [newPincodes, setNewPincodes] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);

  const toggleCityActive = (id: string) => {
    setHubs(
      hubs.map((h) => (h.id === id ? { ...h, isActive: !h.isActive } : h))
    );
  };

  const handleAddHub = (e: React.FormEvent) => {
    e.preventDefault();
    if (newCityName && newCityState) {
      const newHub = {
        id: newCityName.toLowerCase().replace(/\s+/g, "-"),
        name: newCityName,
        nameHi: newCityName,
        state: newCityState,
        pincodes: newPincodes.split(",").map((s) => s.trim()),
        isActive: true,
      };
      setHubs([...hubs, newHub]);
      setNewCityName("");
      setNewCityState("");
      setNewPincodes("");
      setShowAddForm(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Service Areas & Geofenced Hubs</h1>
          <p className="text-xs text-slate-500">
            Define active metropolitan operational zones, serviceable pincodes, and launch new cities.
          </p>
        </div>

        <Button
          onClick={() => setShowAddForm(!showAddForm)}
          variant="secondary"
          size="sm"
          className="font-bold rounded-xl gap-1.5 shadow-glow"
        >
          <Plus className="h-4 w-4" />
          <span>Launch New City Hub</span>
        </Button>
      </div>

      {showAddForm && (
        <form onSubmit={handleAddHub} className="rounded-3xl border border-brand-300 bg-brand-50/60 p-6 shadow-floating space-y-4">
          <h3 className="text-sm font-bold text-navy-950">Add Operational City Hub</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Input
              value={newCityName}
              onChange={(e) => setNewCityName(e.target.value)}
              placeholder="City Name (e.g. Chandigarh)"
              required
            />
            <Input
              value={newCityState}
              onChange={(e) => setNewCityState(e.target.value)}
              placeholder="State (e.g. Punjab / Haryana)"
              required
            />
            <Input
              value={newPincodes}
              onChange={(e) => setNewPincodes(e.target.value)}
              placeholder="Pincodes (comma-separated)"
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" variant="default" size="sm" className="font-bold rounded-xl">
              Save & Activate Hub
            </Button>
            <Button
              type="button"
              onClick={() => setShowAddForm(false)}
              variant="outline"
              size="sm"
              className="rounded-xl"
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {hubs.map((hub) => (
          <div
            key={hub.id}
            className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-brand-600" />
                <h3 className="text-base font-bold text-navy-950">{hub.name}</h3>
              </div>
              <Badge variant={hub.isActive ? "success" : "default"} size="sm">
                {hub.isActive ? "Active Hub" : "Disabled"}
              </Badge>
            </div>

            <p className="text-xs text-slate-500">
              State: <span className="font-semibold text-slate-700">{hub.state}</span>
            </p>

            <div className="space-y-1">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Primary Pincodes
              </span>
              <div className="flex flex-wrap gap-1">
                {hub.pincodes.map((pin) => (
                  <span
                    key={pin}
                    className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-mono text-slate-700 font-semibold"
                  >
                    {pin}
                  </span>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
              <button
                onClick={() => toggleCityActive(hub.id)}
                className="text-xs font-bold text-slate-600 hover:text-brand-600 underline"
              >
                {hub.isActive ? "Pause Operations" : "Resume Operations"}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
