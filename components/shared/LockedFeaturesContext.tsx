"use client";

import { createContext, useContext } from "react";
import type { FeatureKey } from "@/lib/entitlements/features";

/**
 * What the account's package does not include, from the panel's shell. A part
 * of a page checks its own key to leave out what the server would refuse.
 * Nothing is locked outside a provider.
 */
const LockedFeaturesContext = createContext<readonly FeatureKey[]>([]);

export const LockedFeaturesProvider = LockedFeaturesContext.Provider;

export function useFeatureLocked(feature: FeatureKey): boolean {
  return useContext(LockedFeaturesContext).includes(feature);
}
