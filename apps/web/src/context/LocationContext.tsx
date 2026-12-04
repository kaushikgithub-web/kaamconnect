"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import { CityHub } from "@/types";
import { CITY_HUBS } from "@/lib/constants";

interface LocationContextType {
  selectedCity: CityHub;
  setSelectedCity: (city: CityHub) => void;
  pincode: string;
  setPincode: (pin: string) => void;
  isDetecting: boolean;
  detectLocation: () => Promise<void>;
}

const LocationContext = createContext<LocationContextType | undefined>(undefined);

export function LocationProvider({ children }: { children: React.ReactNode }) {
  const [selectedCity, setSelectedCityState] = useState<CityHub>(CITY_HUBS[0]);
  const [pincode, setPincode] = useState<string>("226010");
  const [isDetecting, setIsDetecting] = useState<boolean>(false);

  useEffect(() => {
    const saved = localStorage.getItem("kaamconnect_city");
    if (saved) {
      const match = CITY_HUBS.find((c) => c.id === saved);
      if (match) setSelectedCityState(match);
    }
  }, []);

  const setSelectedCity = (city: CityHub) => {
    setSelectedCityState(city);
    localStorage.setItem("kaamconnect_city", city.id);
  };

  const detectLocation = async () => {
    setIsDetecting(true);
    try {
      if ("geolocation" in navigator) {
        navigator.geolocation.getCurrentPosition(
          () => {
            // Simulated reverse geocode to closest metro hub
            setSelectedCity(CITY_HUBS[0]);
            setIsDetecting(false);
          },
          () => {
            setIsDetecting(false);
          },
          { timeout: 5000 }
        );
      } else {
        setIsDetecting(false);
      }
    } catch {
      setIsDetecting(false);
    }
  };

  return (
    <LocationContext.Provider
      value={{
        selectedCity,
        setSelectedCity,
        pincode,
        setPincode,
        isDetecting,
        detectLocation,
      }}
    >
      {children}
    </LocationContext.Provider>
  );
}

export function useLocation() {
  const context = useContext(LocationContext);
  if (!context) {
    throw new Error("useLocation must be used within a LocationProvider");
  }
  return context;
}
