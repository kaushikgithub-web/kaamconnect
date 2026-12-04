"use client";

import React, { useState } from "react";
import {
  Grid,
  Plus,
  Edit2,
  Trash2,
  CheckCircle2,
  Coins,
  Clock,
  Layers,
} from "lucide-react";
import { SERVICE_CATEGORIES, SERVICE_ITEMS } from "@/lib/constants";
import { formatCurrency } from "@/lib/utils";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";

export default function AdminServicesManagementPage() {
  const [categories, setCategories] = useState(SERVICE_CATEGORIES);
  const [services, setServices] = useState(SERVICE_ITEMS);
  const [selectedCatId, setSelectedCatId] = useState(SERVICE_CATEGORIES[0].id);

  const [newServiceName, setNewServiceName] = useState("");
  const [newServicePrice, setNewServicePrice] = useState("");
  const [showAddForm, setShowAddForm] = useState(false);

  const handleAddService = (e: React.FormEvent) => {
    e.preventDefault();
    if (newServiceName && newServicePrice) {
      const newItem = {
        id: `srv-${Date.now()}`,
        categoryId: selectedCatId,
        slug: newServiceName.toLowerCase().replace(/\s+/g, "-"),
        nameEn: newServiceName,
        nameHi: newServiceName,
        description: "New custom service item added via operations admin dashboard.",
        price: Number(newServicePrice),
        pricingType: "FIXED" as any,
        unit: "per service",
        estimatedDuration: "45 mins",
        included: ["Standard labor and tools included"],
      };
      setServices([newItem, ...services]);
      setNewServiceName("");
      setNewServicePrice("");
      setShowAddForm(false);
    }
  };

  const currentCategory = categories.find((c) => c.id === selectedCatId);
  const filteredServices = services.filter((s) => s.categoryId === selectedCatId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-navy-950">Service Catalog & Rate Cards</h1>
          <p className="text-xs text-slate-500">
            Configure standardized pricing, service descriptions, and manage marketplace categories.
          </p>
        </div>

        <Button
          onClick={() => setShowAddForm(!showAddForm)}
          variant="secondary"
          size="sm"
          className="font-bold rounded-xl gap-1.5 shadow-glow"
        >
          <Plus className="h-4 w-4" />
          <span>Add New Service Task</span>
        </Button>
      </div>

      {showAddForm && (
        <form onSubmit={handleAddService} className="rounded-3xl border border-brand-300 bg-brand-50/60 p-6 shadow-floating space-y-4">
          <h3 className="text-sm font-bold text-navy-950">
            Add New Service Task to {currentCategory?.nameEn}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              value={newServiceName}
              onChange={(e) => setNewServiceName(e.target.value)}
              placeholder="e.g. Geyser Pipeline Connection"
              required
            />
            <Input
              type="number"
              value={newServicePrice}
              onChange={(e) => setNewServicePrice(e.target.value)}
              placeholder="Base Price in ₹ (e.g. 299)"
              required
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" variant="default" size="sm" className="font-bold rounded-xl">
              Save Service to Catalog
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

      {/* Category Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-2">
        {categories.map((cat) => (
          <button
            key={cat.id}
            onClick={() => setSelectedCatId(cat.id)}
            className={`px-4 py-2 rounded-2xl text-xs font-bold transition shrink-0 ${
              selectedCatId === cat.id
                ? "bg-navy-900 text-white shadow-sm"
                : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
            }`}
          >
            {cat.nameEn} ({cat.nameHi})
          </button>
        ))}
      </div>

      {/* Tasks Table for selected category */}
      <div className="rounded-3xl border border-slate-200/80 bg-white p-6 shadow-card space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-bold text-navy-950">
              Tasks in {currentCategory?.nameEn} ({currentCategory?.nameHi})
            </h2>
            <p className="text-xs text-slate-500">
              Pricing model: <span className="font-bold text-brand-700">{currentCategory?.pricingType}</span>
            </p>
          </div>
          <span className="text-xs text-slate-400 font-medium">
            {filteredServices.length} defined items
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400 font-semibold uppercase tracking-wider">
                <th className="pb-3">Task Name</th>
                <th className="pb-3">Estimated Time</th>
                <th className="pb-3">Base Fare</th>
                <th className="pb-3">Pricing Model</th>
                <th className="pb-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredServices.map((srv) => (
                <tr key={srv.id} className="hover:bg-slate-50 transition">
                  <td className="py-3">
                    <span className="font-bold text-navy-950 block">{srv.nameEn}</span>
                    <span className="text-[10px] text-slate-500">{srv.nameHi}</span>
                  </td>
                  <td className="py-3 text-slate-600">{srv.estimatedDuration}</td>
                  <td className="py-3 font-black text-navy-950 text-sm">
                    {formatCurrency(srv.price)} <span className="text-[10px] font-normal text-slate-400">/{srv.unit}</span>
                  </td>
                  <td className="py-3">
                    <Badge variant={srv.pricingType === "DAILY_WAGE" ? "warning" : "primary"} size="sm">
                      {srv.pricingType}
                    </Badge>
                  </td>
                  <td className="py-3 text-right">
                    <button className="text-brand-600 font-bold hover:underline">Edit Rate</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
