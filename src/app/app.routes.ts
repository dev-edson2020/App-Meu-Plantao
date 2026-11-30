import { Component, inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { getSupabase } from './core/supabase-client';
@Component({selector:'app-route-marker',standalone:true,template:''}) export class AppRouteMarkerComponent {}
const requireAuth: CanActivateFn = async () => {
  const router = inject(Router);
  try {
    const supabase = await getSupabase();
    if (!supabase) return router.createUrlTree(['/login']);
    const { data, error } = await supabase.auth.getSession();
    return error || !data.session ? router.createUrlTree(['/login']) : true;
  } catch {
    return router.createUrlTree(['/login']);
  }
};
// Restore an existing session when opening the installed app or the login URL.
const restoreSession: CanActivateFn = async (_route, state) => {
  const router = inject(Router);
  const url = router.parseUrl(state.url);
  const hash = url.fragment ?? window.location.hash;
  // Password recovery and authentication callbacks must reach the login screen.
  if (/type=recovery|access_token=|error=/.test(hash) ||
      url.queryParams['code'] || url.queryParams['error'] ||
      url.queryParams['type'] === 'recovery') return true;
  try {
    const supabase = await getSupabase();
    if (!supabase) return true;
    const { data, error } = await supabase.auth.getSession();
    return !error && data.session ? router.createUrlTree(['/dashboard']) : true;
  } catch {
    return true;
  }
};
export const routes: Routes=[{path:'',pathMatch:'full',redirectTo:'login'},{path:'login',component:AppRouteMarkerComponent,canActivate:[restoreSession]},{path:'dashboard',component:AppRouteMarkerComponent,canActivate:[requireAuth]},{path:'register',component:AppRouteMarkerComponent,canActivate:[requireAuth]},{path:'records',component:AppRouteMarkerComponent,canActivate:[requireAuth]},{path:'reports',component:AppRouteMarkerComponent,canActivate:[requireAuth]},{path:'profile',component:AppRouteMarkerComponent,canActivate:[requireAuth]},{path:'**',redirectTo:'login'}];
