import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, Apple, Camera, ArrowDownRight, ArrowUpRight, BarChart3, Bell, CalendarDays, Check, ChevronDown, ChevronRight, CircleHelp, Clock3, CloudDownload, Coffee, Flame, Gauge, HeartPulse, History, Home, Leaf, LoaderCircle, LogOut, Menu, MessageSquareText, MoreHorizontal, Pencil, Plus, Scale, Settings, ShieldCheck, Sparkles, Target, Trash2, Utensils, Wallet, X, Zap } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { deleteUser, onAuthStateChanged, reauthenticateWithPopup, signInWithPopup, signOut } from 'firebase/auth';
import { auth, firebaseConfigured, functions, googleProvider } from './firebase';
import { httpsCallable } from 'firebase/functions';
import { deleteCloudData, deleteCloudMeal, replaceCloudData, saveCloudData, subscribeCloudData } from './cloudSync';
import { COUNTRIES, DEFAULT_COUNTRY_CODE } from './countries';
import { createNutritionSnapshot, NUTRIENTS } from './nutritionSchema';
import { aggregateNutrientTrend } from './nutritionTrends';
import { getNutritionReference } from './nutritionReferences';
import './style.css';

const dateKey = date => [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
const today = () => dateKey(new Date());

const formatLongDate = date => date ? new Date(date+'T00:00:00').toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}) : '';
const shiftDate = (date,days) => { const value=new Date(date+'T00:00:00'); value.setDate(value.getDate()+days); return dateKey(value); };
const buildCalorieTrend = (meals,start,end,period) => {
  const groups=new Map();
  const startDate=new Date(start+'T00:00:00');
  const endDate=new Date(end+'T00:00:00');
  for(let cursor=new Date(startDate);cursor<=endDate;cursor.setDate(cursor.getDate()+1)){
    const date=dateKey(cursor);
    let key=date,label=formatLongDate(date);
    if(period==='weekly'){const week=new Date(date+'T00:00:00');week.setDate(week.getDate()-((week.getDay()+6)%7));key=dateKey(week);label='Week of '+formatLongDate(key);}
    if(period==='monthly'){key=date.slice(0,7);const [year,month]=key.split('-').map(Number);label=new Date(year,month-1,1).toLocaleDateString('en-GB',{month:'short',year:'numeric'});}
    if(!groups.has(key))groups.set(key,{period:key,label,calories:0,mealCount:0});
  }
  for(const meal of meals){const date=meal?.date;if(!date||date<start||date>end)continue;let key=date;if(period==='weekly'){const week=new Date(date+'T00:00:00');week.setDate(week.getDate()-((week.getDay()+6)%7));key=dateKey(week);}if(period==='monthly')key=date.slice(0,7);const group=groups.get(key);if(group){group.calories+=Number(meal.calories)||0;group.mealCount++;}}
  return [...groups.values()].sort((a,b)=>a.period.localeCompare(b.period));
};

const seedProfile = { age: 21, sex: 'male', height: 175, weight: 70, targetWeight: 65, activity: 'moderate', goal: 'lose', pace: 0.25, countryCode: DEFAULT_COUNTRY_CODE };
const seedMeals = [];
const read = (key, fallback) => { try { const value = localStorage.getItem(key); return value ? JSON.parse(value) : fallback; } catch { return fallback; } };
const fmt = n => Math.round(Number(n)||0).toLocaleString('en-IN');
const fmtNutrient = n => Number(n).toLocaleString('en-IN',{ maximumFractionDigits: 2 });
const numOrNull = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const LEGACY_NUTRIENT_FIELDS = { energy_kcal: 'calories', protein_g: 'protein', carbohydrate_g: 'carbs', total_fat_g: 'fat', fiber_g: 'fiber', total_sugars_g: 'sugar' };
const getMealNutrientEntry = (meal, key, unit) => {
  const saved = meal?.nutrition?.nutrients?.[key];
  if (saved) return saved;
  const legacyField = LEGACY_NUTRIENT_FIELDS[key];
  const value = legacyField ? numOrNull(meal?.[legacyField]) : null;
  return value === null ? null : { value, unit, status: 'estimated', source: 'legacy-meal-record' };
};

async function compressImageFile(file) {
  if (typeof createImageBitmap !== 'function') throw new Error('Image processing is not supported in this browser.');
  const bitmap = await createImageBitmap(file);
  const maxDimension = 1600;
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) { bitmap.close?.(); throw new Error('Could not prepare this image.'); }
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();

  const toBlob = quality => new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
  let blob = await toBlob(0.82);
  if (!blob) throw new Error('Could not compress one of your photos.');
  if (blob.size > 1_500_000) blob = await toBlob(0.68);
  if (!blob || blob.size > 1_500_000) throw new Error('A photo is still too large after compression. Please choose a smaller image.');

  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Could not read one of your photos.'));
    reader.readAsDataURL(blob);
  });
  return { mimeType: 'image/jpeg', data, compressedSize: blob.size };
}
const calcTargets = p => {
  const bmr = 10*p.weight + 6.25*p.height - 5*p.age + 5;
  const factors = { sedentary:1.2, light:1.375, moderate:1.55, high:1.725 };
  const tdee = bmr*(factors[p.activity] || 1.55);
  const adjustment = p.goal === 'lose' ? p.pace*7700/7 : p.goal === 'gain' ? p.pace*7700/7 : 0;
  const calories = Math.max(1500, Math.round(tdee + (p.goal === 'lose' ? -adjustment : adjustment)));
  const protein = Math.round(p.weight * (p.goal === 'gain' ? 1.8 : 1.6));
  const fat = Math.round(calories*.28/9);
  const carbs = Math.max(0, Math.round((calories-protein*4-fat*9)/4));
  return { bmr:Math.round(bmr), tdee:Math.round(tdee), calories, protein, carbs, fat };
};
const demoMeals = [
  {id:'demo1',date:today(),time:'08:30',category:'Breakfast',name:'Idli, sambar & chutney',items:[{name:'Idli (2 medium)',calories:116,protein:4,carbs:24,fat:1,fiber:2},{name:'Sambar (1 bowl)',calories:100,protein:5,carbs:15,fat:2,fiber:4},{name:'Coconut chutney (2 tbsp)',calories:70,protein:1,carbs:3,fat:6,fiber:1}],calories:286,protein:10,carbs:42,fat:9,fiber:7,sugar:4,assessment:'A balanced, familiar breakfast with useful fibre from sambar. Protein is moderate; consider adding a protein-rich side if this meal needs to keep you full longer.',quality:'Good',source:'demo'}
];

function App(){
  const [profile,setProfile] = useState(seedProfile);
  const [meals,setMeals] = useState(seedMeals);
  const [weights,setWeights] = useState([]);
  const [model,setModel] = useState('gemini-3.5-flash-lite');
  const [page,setPage] = useState('Dashboard');
  const [prompt,setPrompt] = useState('');
  const [category,setCategory] = useState('Meal');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [draft,setDraft] = useState(null);
  const [attachments,setAttachments] = useState([]);
  const [mealPhotoCameraActive,setMealPhotoCameraActive] = useState(false);
  const [mealPhotoCameraError,setMealPhotoCameraError] = useState('');
  const mealPhotoVideoRef = useRef(null);
  const mealPhotoStreamRef = useRef(null);
  const [selectedPhotoId,setSelectedPhotoId] = useState(null);
  const [showDraftNutrition,setShowDraftNutrition] = useState(false);
    const [trendNutrient,setTrendNutrient] = useState('sodium_mg');
  const [caloriePeriod,setCaloriePeriod] = useState('daily');
  const [calorieRange,setCalorieRange] = useState('30d');
  const [calorieStart,setCalorieStart] = useState(shiftDate(today(),-29));
  const [calorieEnd,setCalorieEnd] = useState(today());
  const [nutrientPeriod,setNutrientPeriod] = useState('daily');
  const [nutrientRange,setNutrientRange] = useState('30d');
  const [nutrientStart,setNutrientStart] = useState(shiftDate(today(),-29));
  const [nutrientEnd,setNutrientEnd] = useState(today());
  const [historyRange,setHistoryRange] = useState('all');
  const [historyStart,setHistoryStart] = useState('');
  const [historyEnd,setHistoryEnd] = useState(today());
  const [logDate,setLogDate] = useState(today());
  const [editingMealId,setEditingMealId] = useState(null);
  const [editMealDate,setEditMealDate] = useState(today());
  const [editMealTime,setEditMealTime] = useState('12:00');
  const [editMealCategory,setEditMealCategory] = useState('Meal');
  const [editMealName,setEditMealName] = useState('');
  const attachmentUrlsRef = useRef(new Set());
  const [selectedMealId,setSelectedMealId] = useState(null);
  const [showSetup,setShowSetup] = useState(false);
  const [mobileNav,setMobileNav] = useState(false);
  const [editingProfile,setEditingProfile] = useState(false);
  const [weightInput,setWeightInput] = useState('');
  const [showAll,setShowAll] = useState(false);
  const [authUser,setAuthUser] = useState(null);
  const [authLoading,setAuthLoading] = useState(true);
  const [cloudReady,setCloudReady] = useState(false);
  const [syncStatus,setSyncStatus] = useState('local');
  const [authError,setAuthError] = useState('');
  const [aiUsage,setAiUsage] = useState(null);
  const [usageLoading,setUsageLoading] = useState(false);
  const [access,setAccess] = useState(null);
  const [demoUsage,setDemoUsage] = useState(null);
  const [billingConsent,setBillingConsent] = useState(false);
  const [checkoutBusy,setCheckoutBusy] = useState(false);
  const [billingMessage,setBillingMessage] = useState('');
  const [billingError,setBillingError] = useState('');
  const [accountDeleteBusy,setAccountDeleteBusy] = useState(false);
  const [sessionRevokeBusy,setSessionRevokeBusy] = useState(false);
  const [sessionRevokeError,setSessionRevokeError] = useState('');
  const sessionRevokingRef = useRef(false);
  const [accountDeleteError,setAccountDeleteError] = useState('');
  const targets = useMemo(()=>calcTargets(profile),[profile]);
  const latestWeight = [...weights].filter(item=>Number.isFinite(Number(item.weight))&&typeof item.date==='string').sort((a,b)=>b.date.localeCompare(a.date))[0] || null;
  const weightChartData = [...weights].filter(item=>Number.isFinite(Number(item.weight))&&typeof item.date==='string').sort((a,b)=>a.date.localeCompare(b.date)).map(item=>({date:item.date,label:new Date(item.date+'T00:00:00').toLocaleDateString('en-IN',{day:'numeric',month:'short'}),weight:Number(item.weight)}));
  const displayedWeight = latestWeight?.weight ?? profile.weight;
  const dashboardChartData = useMemo(()=>buildCalorieTrend(meals,shiftDate(today(),-6),today(),'daily').map(point=>({...point,weekdayLabel:new Date(point.period+'T00:00:00').toLocaleDateString('en-IN',{weekday:'short'})})),[meals]);
  const calorieEndDate = calorieRange==='custom' ? (calorieEnd||today()) : today();
  const calorieStartDate = calorieRange==='all' ? (meals.map(m=>m.date).filter(Boolean).sort()[0]||today()) : calorieRange==='custom' ? (calorieStart||shiftDate(calorieEndDate,-29)) : shiftDate(calorieEndDate,({ '7d':-6,'30d':-29,'90d':-89,'1y':-364 })[calorieRange]??-29);
  const calorieMeals = meals.filter(meal=>meal.date>=calorieStartDate&&meal.date<=calorieEndDate);
  const calorieChartData = useMemo(()=>buildCalorieTrend(calorieMeals,calorieStartDate,calorieEndDate,caloriePeriod),[calorieMeals,calorieStartDate,calorieEndDate,caloriePeriod]);
  const nutrientEndDate = nutrientRange==='custom' ? (nutrientEnd||today()) : today();
  const nutrientStartDate = nutrientRange==='all' ? (meals.map(m=>m.date).filter(Boolean).sort()[0]||today()) : nutrientRange==='custom' ? (nutrientStart||shiftDate(nutrientEndDate,-29)) : shiftDate(nutrientEndDate,({ '7d':-6,'30d':-29,'90d':-89,'1y':-364 })[nutrientRange]??-29);
  const nutrientMeals = meals.filter(meal=>meal.date>=nutrientStartDate&&meal.date<=nutrientEndDate);
  const historyEndDate = historyRange==='custom' ? (historyEnd||today()) : today();
  const historyStartDate = historyRange==='all' ? '' : historyRange==='custom' ? historyStart : shiftDate(historyEndDate,({ '7d':-6,'30d':-29,'90d':-89 })[historyRange]??-29);
  const filteredHistoryMeals = meals.filter(meal=>(!historyStartDate||meal.date>=historyStartDate)&&meal.date<=historyEndDate);
  const historyGroups = Object.entries(filteredHistoryMeals.reduce((groups,meal)=>{(groups[meal.date] ||= []).push(meal);return groups;},{})).sort(([a],[b])=>b.localeCompare(a));
  const todayMeals = meals.filter(m=>m.date===today());
  const selectedMeal = meals.find(meal => String(meal.id) === String(selectedMealId)) || null;
  const selectedMealProducts = Array.isArray(selectedMeal?.analysisSnapshot?.products)
    ? selectedMeal.analysisSnapshot.products.filter(product => product && typeof product === 'object')
    : selectedMeal?.analysisSnapshot?.product && typeof selectedMeal.analysisSnapshot.product === 'object'
      ? [selectedMeal.analysisSnapshot.product] : [];
  const nutrientTrend = useMemo(() => aggregateNutrientTrend(nutrientMeals, trendNutrient, nutrientPeriod), [nutrientMeals, trendNutrient, nutrientPeriod]);
  const latestTrend = nutrientTrend[nutrientTrend.length - 1] || null;
  const trendReference = useMemo(() => getNutritionReference(trendNutrient, profile), [trendNutrient, profile]);
  const trendMeta = NUTRIENTS.find(([key])=>key===trendNutrient)?.slice(1,3) || ['Nutrient',''];
  const totals = todayMeals.reduce((a,m)=>({calories:a.calories+(+m.calories||0),protein:a.protein+(+m.protein||0),carbs:a.carbs+(+m.carbs||0),fat:a.fat+(+m.fat||0),fiber:a.fiber+(+m.fiber||0)}),{calories:0,protein:0,carbs:0,fat:0,fiber:0});
  const dailyNutrientRows = useMemo(() => NUTRIENTS
    .filter(([key, , , group]) => !['energy', 'macros'].includes(group))
    .map(([key, label, unit, group]) => {
      const known = todayMeals.map(meal => getMealNutrientEntry(meal, key, unit)?.value).filter(value => value !== null && value !== undefined && Number.isFinite(Number(value)));
      const reference = getNutritionReference(key, profile);
      return { key, label, unit, group, consumed: known.length ? known.reduce((sum, value) => sum + Number(value), 0) : null, knownMeals: known.length, mealCount: todayMeals.length, reference };
    })
    .filter(item => item.reference || item.consumed !== null), [todayMeals, profile]);
  const remaining = targets.calories-totals.calories;
  const progress = Math.min(100,totals.calories/targets.calories*100);
  useEffect(() => {
    if (!firebaseConfigured || !auth) { setAuthLoading(false); return undefined; }
    return onAuthStateChanged(auth, (user) => {
      if (user) sessionRevokingRef.current = false;
      setAuthUser(user);
      setCloudReady(false);
      setSyncStatus(user ? 'loading' : 'local');
      setAuthError('');
      setAuthLoading(false);
    }, (error) => {
      setAuthError(error.message || 'Could not check your sign-in status.');
      setAuthLoading(false);
    });
  }, []);
  useEffect(() => {
    if (!authUser) { setCloudReady(false); return undefined; }
    let active = true;
    let migrated = false;
    setCloudReady(false);
    setSyncStatus('loading');
    const unsubscribe = subscribeCloudData(authUser.uid, async (cloud, changed) => {
      if (!active) return;
      try {
        if (changed === 'initial' && !migrated && !cloud.hasCloudData) {
          migrated = true;
          const legacyProfile = read('nt_profile', null);
          const legacyMeals = read('nt_meals', null);
          const legacyWeights = read('nt_weights', null);
          const migratedProfile = { ...seedProfile, ...(legacyProfile || profile), countryCode: /^[A-Z]{2}$/.test((legacyProfile || profile).countryCode || '') ? (legacyProfile || profile).countryCode : DEFAULT_COUNTRY_CODE };
          const migratedMeals = Array.isArray(legacyMeals) ? legacyMeals : meals;
          const migratedWeights = Array.isArray(legacyWeights) ? legacyWeights : weights;
          if (legacyProfile) setProfile(migratedProfile);
          if (Array.isArray(legacyMeals)) setMeals(legacyMeals);
          if (Array.isArray(legacyWeights)) setWeights(legacyWeights);
          await saveCloudData(authUser.uid, { profile: migratedProfile, meals: migratedMeals, weights: migratedWeights });
          localStorage.removeItem('nt_profile');
          localStorage.removeItem('nt_meals');
          localStorage.removeItem('nt_weights');
          localStorage.removeItem('nt_setup_done');
        } else {
          migrated = true;
          if (changed === 'initial' || changed === 'profile') {
            if (cloud.profile) { const remoteProfile = { ...seedProfile, ...cloud.profile, countryCode: /^[A-Z]{2}$/.test(cloud.profile.countryCode || '') ? cloud.profile.countryCode : DEFAULT_COUNTRY_CODE }; setProfile(current => JSON.stringify(current) === JSON.stringify(remoteProfile) ? current : remoteProfile); }
            if (cloud.weights) setWeights(current => JSON.stringify(current) === JSON.stringify(cloud.weights) ? current : cloud.weights);
          }
          if (changed === 'initial' || changed === 'meals') {
            setMeals(current => {
              const currentById = new Map(current.map((meal) => [String(meal.id), meal]));
              const remoteById = new Map(cloud.meals.map((meal) => [String(meal.id), meal]));
              if (currentById.size === remoteById.size && [...remoteById].every(([id, meal]) => JSON.stringify(currentById.get(id)) === JSON.stringify(meal))) return current;
              return cloud.meals;
            });
          }
        }
        if (active) { setCloudReady(true); setSyncStatus('synced'); setAuthError(''); }
      } catch (error) {
        if (active) { setSyncStatus('error'); setAuthError(error.message || 'Cloud sync failed. Your account data is still available.'); }
      }
    }, (error) => {
      // A permission denial means this Firebase session can no longer access
      // its account data. Fail closed: stop rendering the app and return to sign-in.
      if (!active || (sessionRevokingRef.current && error.code === 'permission-denied')) return;
      setCloudReady(false);
      setSyncStatus('error');
      if (error.code === 'permission-denied') {
        setAuthError('Your session is no longer authorized. Please sign in again.');
        signOut(auth).catch((signOutError) => {
          setAuthError(signOutError.message || 'Your session expired. Please reload and sign in again.');
        });
      } else {
        setAuthError(error.message || 'Cloud sync failed. Your account data is still available.');
      }
    });
    return () => { active = false; unsubscribe(); };
  // Initial hydration is intentionally tied to the signed-in account only.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser?.uid]);
  useEffect(() => {
    if (!authUser || !cloudReady || accountDeleteBusy) return undefined;
    const timer = setTimeout(() => {
      saveCloudData(authUser.uid, { profile, weights, meals })
        .catch((error) => {
          setCloudReady(false);
          setSyncStatus('error');
          if (error.code === 'permission-denied') {
            setAuthError('Your session is no longer authorized. Please sign in again.');
            signOut(auth).catch(() => {});
          } else {
            setAuthError(error.message || 'Could not save to cloud. Your account data remains available.');
          }
        });
    }, 900);
    return () => clearTimeout(timer);
  }, [authUser, cloudReady, profile, weights, meals, accountDeleteBusy]);
  useEffect(() => {
    if (!authUser) { setAiUsage(null); setAccess(null); setDemoUsage(null); return undefined; }
    let active = true;
    setUsageLoading(true);
    authUser.getIdToken().then(async token => {
      const headers = { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' };
      const [accessResponse, usageResponse] = await Promise.all([
        fetch('/api/access', { method: 'POST', headers, body: JSON.stringify({}) }),
        fetch('/api/usage', { method: 'POST', headers, body: JSON.stringify({}) }),
      ]);
      const accessData = await accessResponse.json();
      if (!accessResponse.ok) throw new Error(accessData?.error || 'Could not load account access.');
      const usageData = usageResponse.ok ? await usageResponse.json() : null;
      if (active) {
        setAccess(accessData.access);
        setDemoUsage(accessData.demoUsage);
        setAiUsage(usageData?.usage || null);
      }
    }).catch(() => {
      if (active) { setAiUsage(null); setAccess(null); setDemoUsage(null); }
    }).finally(() => {
      if (active) setUsageLoading(false);
    });
    return () => { active = false; };
  }, [authUser?.uid]);

  useEffect(()=>{ if('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{}); },[]);
  useEffect(()=>{ if(notice){const t=setTimeout(()=>setNotice(''),3200);return()=>clearTimeout(t);} },[notice]);
  useEffect(() => () => { attachmentUrlsRef.current.forEach(url => URL.revokeObjectURL(url)); attachmentUrlsRef.current.clear(); }, []);
  useEffect(() => {
    if (page !== 'AI Food Logger') {   setMealPhotoCameraActive(false); }
  }, [page]);
  useEffect(() => {
    if (!mealPhotoCameraActive) return;
    let cancelled = false;
    const startPhotoCamera = async () => {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Camera capture requires HTTPS (or localhost) and browser camera permission.');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
      mealPhotoStreamRef.current = stream;
      const video = mealPhotoVideoRef.current;
      if (!video) throw new Error('Camera preview could not be initialized.');
      video.srcObject = stream;
      await video.play();
    };
    startPhotoCamera().catch(error => { if (!cancelled) { setMealPhotoCameraError(error?.name === 'NotAllowedError' ? 'Camera permission was denied. Allow camera access in your browser settings.' : error?.message || 'Could not open the camera.'); setMealPhotoCameraActive(false); } });
    return () => {
      cancelled = true;
      mealPhotoStreamRef.current?.getTracks().forEach(track => track.stop());
      mealPhotoStreamRef.current = null;
      if (mealPhotoVideoRef.current) mealPhotoVideoRef.current.srcObject = null;
    };
  }, [mealPhotoCameraActive]);
  useEffect(() => { attachments.forEach(item => { URL.revokeObjectURL(item.previewUrl); attachmentUrlsRef.current.delete(item.previewUrl); }); setAttachments([]); }, [authUser?.uid]);

  const openMealLogger=(date=today())=>{setLogDate(date);setDraft(null);setError('');setPage('AI Food Logger');};
  const handleGoogleSignIn = async () => {
    if (!firebaseConfigured || !auth) {
      setAuthError('Cloud sign-in is not configured yet. Add the Firebase environment variables to enable it.');
      return;
    }
    setAuthError('');
    setAuthLoading(true);
    try { await signInWithPopup(auth, googleProvider); }
    catch (error) {
      setAuthError(error.code === 'auth/popup-closed-by-user' ? 'Sign-in window was closed.' : (error.message || 'Google sign-in failed.'));
    } finally { setAuthLoading(false); }
  };
  const handleSignOut = async () => {
    if (!auth) return;
    try {
      setCloudReady(false);
      await signOut(auth);
      setSyncStatus('local');
      setProfile(seedProfile); setMeals([]); setWeights([]); setAiUsage(null); setAccess(null); setDemoUsage(null);
      setNotice('Signed out.');
    } catch (error) { setAuthError(error.message || 'Could not sign out.'); }
  };
  const handleRevokeSessions = async () => {
    if (!authUser || !auth || !functions || sessionRevokeBusy) return;
    if (!window.confirm('Sign out NutriTrack AI on every device? You will be signed out here too and need to sign in again.')) return;

    setSessionRevokeBusy(true);
    setSessionRevokeError('');
    sessionRevokingRef.current = true;

    let revokeError = '';
    try {
      // The callable revokes this user's sessions; no second Google popup is needed.
      await httpsCallable(functions, 'revokeMySessions')({});
    } catch (error) {
      // The server may have completed Firebase revocation before a downstream
      // security update failed. Always try to end this browser session as well.
      revokeError = error.message || 'The server could not confirm session revocation.';
    }

    try {
      await signOut(auth);
      setAuthUser(null);
      setCloudReady(false);
      setSyncStatus('local');
      setProfile(seedProfile);
      setMeals([]);
      setWeights([]);
      setAiUsage(null);
      setAccess(null);
      setDemoUsage(null);

      if (revokeError) {
        // Keep infrastructure details in Cloud Function logs. The user only
        // needs to know that this browser is signed out and global confirmation
        // is pending; do not expose internal Worker/D1 diagnostics in the UI.
        setSessionRevokeError('This device has been signed out. NutriTrack could not verify that every service has completed sign-out on all devices. Please retry this action after signing in again.');
      } else {
        setAuthError('');
        setNotice('You have been signed out on all devices.');
      }
    } catch (error) {
      // Keep the account visible if Firebase itself could not sign out locally.
      sessionRevokingRef.current = false;
      setSessionRevokeError(error.message || 'Could not sign out this device. Please retry.');
    } finally {
      setSessionRevokeBusy(false);
    }
  };
  const handleDeleteAccount = async () => {
    if (!authUser || !auth) return;
    const confirmed = window.confirm('Permanently delete your NutriTrack account? This removes your profile, meals, weight history and usage records, cancels any Razorpay subscription immediately, and deletes your sign-in account. This cannot be undone.');
    if (!confirmed) return;
    setAccountDeleteBusy(true);
    setAccountDeleteError('');
    setCloudReady(false);
    let deletionStarted = false;
    try {
      await reauthenticateWithPopup(authUser, googleProvider);
      deletionStarted = true;
      const token = await authUser.getIdToken(true);
      await deleteCloudData(authUser.uid);
      const response = await fetch('/api/delete-account-data', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: '{}'
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not remove account records.');
      await deleteUser(authUser);
      localStorage.removeItem('nt_profile');
      localStorage.removeItem('nt_meals');
      localStorage.removeItem('nt_weights');
      localStorage.removeItem('nt_setup_done');
      setProfile(seedProfile); setMeals([]); setWeights([]);
      setAiUsage(null); setAccess(null); setDemoUsage(null);
      setNotice('Your NutriTrack account has been permanently deleted.');
    } catch (error) {
      if (!deletionStarted) setCloudReady(true);
      const message = error.code === 'auth/popup-closed-by-user'
        ? 'Google re-authentication was cancelled. Your account was not deleted.'
        : error.code === 'auth/requires-recent-login'
          ? 'Please sign in with Google again, then retry account deletion.'
          : (error.message || 'Could not delete your account. Please try again.');
      setAccountDeleteError(message);
    } finally {
      setAccountDeleteBusy(false);
    }
  };
  const refreshAccountAccess = async () => {
    if (!authUser) return;
    try {
      const token = await authUser.getIdToken(true);
      const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
      const response = await fetch('/api/access', { method: 'POST', headers, body: '{}' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not refresh access.');
      setAccess(data.access); setDemoUsage(data.demoUsage);
      const usageResponse = await fetch('/api/usage', { method: 'POST', headers, body: '{}' });
      if (usageResponse.ok) setAiUsage((await usageResponse.json()).usage);
      setBillingMessage('Account access refreshed.');
    } catch (error) { setBillingError(error.message || 'Could not refresh account access.'); }
  };
  const startSubscription = async (planCode) => {
    if (!billingConsent || !authUser || checkoutBusy) return;
    setCheckoutBusy(true); setBillingError(''); setBillingMessage('');
    try {
      const token = await authUser.getIdToken();
      const response = await fetch('/api/create-subscription', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ planCode }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not create subscription.');
      if (!window.Razorpay) await new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = 'https://checkout.razorpay.com/v1/checkout.js'; script.onload = resolve; script.onerror = () => reject(new Error('Could not load Razorpay Checkout.')); document.body.appendChild(script); });
      const checkout = data.checkout;
      const rzp = new window.Razorpay({ key: checkout.key, subscription_id: checkout.id, name: 'NutriTrack AI', description: planCode === 'monthly' ? '₹75 per month after 3-day trial' : '₹500 per year after 3-day trial', image: '/icons/icon-192.png', prefill: { name: authUser.displayName || '', email: authUser.email || '' }, notes: { product: 'NutriTrack AI', plan_code: planCode }, theme: { color: '#75a843' }, modal: { ondismiss: () => {
        setBillingMessage('Checkout closed. Checking whether the authorization can be safely retried…');
        authUser.getIdToken().then(token => fetch('/api/abandon-subscription', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscriptionId: checkout.id })
        })).then(async response => {
          const result = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(result.error || 'Could not check the abandoned checkout.');
          setBillingMessage(result.released
            ? 'Previous checkout was safely closed. You can try again.'
            : 'Checkout is still being verified by Razorpay. Please wait before retrying.');
        }).catch(() => setBillingMessage('Checkout closed. If retry is blocked, refresh the page and try again in a moment.'));
      } }, handler: async (checkoutResponse) => {
        setBillingMessage('Verifying your subscription…');
        try {
          const token = await authUser.getIdToken();
          const verifyResponse = await fetch('/api/verify-subscription', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subscriptionId: checkoutResponse.razorpay_subscription_id || checkout.id,
              paymentId: checkoutResponse.razorpay_payment_id,
              signature: checkoutResponse.razorpay_signature
            })
          });
          const result = await verifyResponse.json().catch(() => ({}));
          if (!verifyResponse.ok) throw new Error(result.error || 'Could not verify your subscription.');
          setBillingMessage('Subscription verified. Your three-day trial is now active.');
          await refreshAccountAccess();
        } catch (error) {
          setBillingError(error.message || 'Subscription verification failed. Please refresh access or contact support.');
        }
      } });
      rzp.on('payment.failed', event => setBillingError(event.error?.description || 'The authorization did not complete. You can try again.'));
      rzp.open();
    } catch (error) { setBillingError(error.message || 'Could not start checkout.'); }
    finally { setCheckoutBusy(false); }
  };
  const handleAttachmentSelection = event => {
    const incoming = Array.from(event.target.files || []);
    event.target.value = '';
    if (!incoming.length) return;
    if (attachments.length + incoming.length > 5) {
      setError('You can attach up to five photos per analysis.');
      return;
    }
    const unsupported = incoming.find(file => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type));
    if (unsupported) {
      setError('Use JPEG, PNG or WebP photos. Other formats are not supported yet.');
      return;
    }
    const oversized = incoming.find(file => file.size > 15 * 1024 * 1024);
    if (oversized) {
      setError('Each original photo must be 15 MB or smaller.');
      return;
    }
    const combinedOriginalSize = [...attachments.map(item => item.file.size), ...incoming.map(file => file.size)].reduce((total, size) => total + size, 0);
    if (combinedOriginalSize > 30 * 1024 * 1024) {
      setError('The selected original photos must total 30 MB or less.');
      return;
    }
    const next = incoming.map(file => {
      const previewUrl = URL.createObjectURL(file);
      attachmentUrlsRef.current.add(previewUrl);
      return { file, previewUrl, caption: '', type: null };
    });
    setAttachments(current => [...current, ...next]);setSelectedPhotoId(next[next.length-1]?.previewUrl||null);
    setError('');
  };
  const captureMealPhoto = () => {
    const video = mealPhotoVideoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      setMealPhotoCameraError('The camera is not ready yet. Wait for the preview, then capture again.');
      return;
    }
    if (attachments.length >= 5) {
      setMealPhotoCameraError('You can attach up to five photos per analysis.');
      return;
    }
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) { setMealPhotoCameraError('Could not capture this photo.'); return; }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => {
      if (!blob) { setMealPhotoCameraError('Could not prepare the captured photo.'); return; }
      const file = new File([blob], 'meal-camera-' + Date.now() + '.jpg', { type: 'image/jpeg' });
      handleAttachmentSelection({ target: { files: [file], value: '' } });
      setMealPhotoCameraActive(false);
      setMealPhotoCameraError('');
      setNotice('Photo captured. Add an optional caption before analysing.');
    }, 'image/jpeg', 0.88);
  };
  const removeAttachment = previewUrl => {
    URL.revokeObjectURL(previewUrl);
    attachmentUrlsRef.current.delete(previewUrl);
    setAttachments(current => current.filter(item => item.previewUrl !== previewUrl));if(selectedPhotoId===previewUrl)setSelectedPhotoId(attachments.find(item=>item.previewUrl!==previewUrl)?.previewUrl||null);setDraft(null);
  };
  const clearAttachments = () => {
    attachments.forEach(item => {
      URL.revokeObjectURL(item.previewUrl);
      attachmentUrlsRef.current.delete(item.previewUrl);
    });
    setAttachments([]);setSelectedPhotoId(null);
  };
  const analyzeMeal = async () => {
    if(!prompt.trim()&&attachments.length===0)return;
    if(attachments.some(item=>!['food','barcode'].includes(item.type))){setError('Select each attached photo and choose Food photo or Product barcode.');return;}
    if(!authUser||!cloudReady){setError('Your account is not connected to cloud sync. Please sign in again.');return;}
    setBusy(true);setError('');setDraft(null);
    try{
      const token=await authUser.getIdToken();const preparedImages=[];
      for(const item of attachments)preparedImages.push(await compressImageFile(item.file));
      const totalImageBytes=preparedImages.reduce((total,image)=>total+image.compressedSize,0);
      if(totalImageBytes>5*1024*1024)throw new Error('The five photos together must be 5 MB or smaller after compression.');
      const imageAttachments=preparedImages.map(({mimeType,data})=>({mimeType,data}));
      const response=await fetch('/api/photo-analysis',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({prompt:prompt.trim(),category,model,countryCode:profile.countryCode||DEFAULT_COUNTRY_CODE,imageAttachments,photoTypes:attachments.map(item=>item.type),captions:attachments.map(item=>item.caption||'')})});
      const data=await response.json().catch(()=>({}));if(data?.usage)setAiUsage(data.usage);if(data?.demoUsage)setDemoUsage(data.demoUsage);
      if(!response.ok&&(data?.code==='SESSION_REVOKED'||response.status===401)){setCloudReady(false);await signOut(auth).catch(()=>{});throw new Error('Your session has expired. Please sign in again.');}
      if(!response.ok){const wait=data.retryAfter?String(data.retryAfter)+' seconds':null;let detail=data.error||'Photo analysis failed.';if(data.code==='RATE_LIMITED')detail='Please wait '+(wait||'a moment')+' before trying another analysis.';else if(data.code==='DAILY_LIMIT')detail='You have reached your daily AI analysis allowance.';else if(data.code==='MONTHLY_LIMIT')detail='You have reached your monthly AI analysis allowance.';else if(data.code==='GEMINI_RATE_LIMIT')detail=data.error||'Gemini is temporarily rate-limiting requests for this API key. Please wait and try again.';throw new Error(detail);}
      let parsed={};if(data.mealText)parsed=JSON.parse(data.mealText.replace(/^\x60\x60\x60json\s*/,'').replace(/\x60\x60\x60$/,''));
      const legacy=parsed.totals||{};
      const base={calories:legacy.calories??null,protein:legacy.protein??null,carbs:legacy.carbs??null,fat:legacy.fat??null,fiber:legacy.fiber??null,sugar:legacy.sugar??null};
      const products=data.products||[];
      const productItems=products.filter(p=>Number.isFinite(p.nutrients?.energy_kcal)&&['per-100g','per-100ml'].includes(p.nutritionBasis)).map(p=>{const n=p.nutrients;return {name:p.name,quantity:p.nutritionBasis==='per-100ml'?'100 ml':'100 g',calories:n.energy_kcal,protein:n.protein_g,carbs:n.carbohydrate_g,fat:n.total_fat_g,fiber:n.fiber_g,sugar:n.total_sugars_g,nutrients:n,nutrition:createNutritionSnapshot(n,{status:'estimated',source:'Gemini product research; verify package label',basis:p.nutritionBasis}),productBarcode:p.barcode};});
      const add=(x,y)=>Number(x||0)+Number(y||0);
      const productsWithKnownBasis=products.filter(p=>['per-100g','per-100ml'].includes(p.nutritionBasis));
      const productTotals=productsWithKnownBasis.reduce((sum,p)=>{const n=p.nutrients||{};sum.calories=add(sum.calories,n.energy_kcal);sum.protein=add(sum.protein,n.protein_g);sum.carbs=add(sum.carbs,n.carbohydrate_g);sum.fat=add(sum.fat,n.total_fat_g);sum.fiber=add(sum.fiber,n.fiber_g);sum.sugar=add(sum.sugar,n.total_sugars_g);return sum;},{calories:0,protein:0,carbs:0,fat:0,fiber:0,sugar:0});
      const totals={calories:add(base.calories,productTotals.calories),protein:add(base.protein,productTotals.protein),carbs:add(base.carbs,productTotals.carbs),fat:add(base.fat,productTotals.fat),fiber:add(base.fiber,productTotals.fiber),sugar:add(base.sugar,productTotals.sugar)};
      const productNutrientTotals=Object.fromEntries(NUTRIENTS.map(([key])=>[key,productsWithKnownBasis.reduce((sum,p)=>sum+(Number.isFinite(p.nutrients?.[key])?p.nutrients[key]:0),0)]));
      const nutrientValues={...(legacy.nutrients||{})};
      for(const [key,value] of Object.entries(productNutrientTotals)){
        if(value>0) nutrientValues[key]=Number.isFinite(nutrientValues[key])?nutrientValues[key]+value:value;
      }
      Object.assign(nutrientValues,{energy_kcal:totals.calories,protein_g:totals.protein,carbohydrate_g:totals.carbs,total_fat_g:totals.fat,fiber_g:totals.fiber,total_sugars_g:totals.sugar});
      const foodItems=(parsed.items||[]).map(item=>{const values=item.nutrients||{};return {...item,nutrition:createNutritionSnapshot({...values,energy_kcal:values.energy_kcal??item.calories,protein_g:values.protein_g??item.protein,carbohydrate_g:values.carbohydrate_g??item.carbs,total_fat_g:values.total_fat_g??item.fat,fiber_g:values.fiber_g??item.fiber,total_sugars_g:values.total_sugars_g??item.sugar},{status:'estimated',source:'gemini',basis:'item-portion'})};});
      const mealName=parsed.meal_name||(products.length===1?products[0].name:products.length?'Packaged products':'Meal analysis');

      setDraft({...parsed,meal_name:mealName,assessment:parsed.assessment||products.map(p=>p.summary).filter(Boolean).join(' ')||'Product details are AI-interpreted research. Verify them against the physical package.',quality:parsed.quality||(products.length?'AI-researched products':'Estimated'),items:[...foodItems,...productItems],totals,nutrition:createNutritionSnapshot(nutrientValues,{status:'estimated',source:'Gemini food and product photo analysis',basis:'combined-meal'}),category,rawPrompt:prompt,attachments:attachments.map(({file,caption,type},index)=>({name:file.name,mimeType:file.type,originalSize:file.size,caption:caption||'',type,attachmentIndex:index})),products,countryCode:profile.countryCode||DEFAULT_COUNTRY_CODE,date:logDate||today(),time:new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false}),assumptions:[...(parsed.assumptions||[]),...products.flatMap(p=>p.assumptions||[])]});
    }catch(error){setError(error.message||'Could not analyse these photos.');}finally{setBusy(false);}
  };
  const saveMeal = async () => {
    if (!draft || !authUser || !cloudReady || busy) {
      setError('Cloud sync is unavailable. Please sign in again before saving.');
      return;
    }
    const t = draft.totals || {};
    const meal = {id:crypto.randomUUID?.()||String(Date.now()),date:draft.date||today(),time:draft.time||'12:00',category:draft.category||'Meal',name:draft.meal_name||'Meal',countryCode:draft.countryCode||profile.countryCode||DEFAULT_COUNTRY_CODE,items:draft.items||[],nutrition:draft.nutrition||createNutritionSnapshot({energy_kcal:t.calories,protein_g:t.protein,carbohydrate_g:t.carbs,total_fat_g:t.fat,fiber_g:t.fiber,total_sugars_g:t.sugar},{status:'estimated',source:'gemini',basis:'whole-meal'}),analysisSnapshot:{schemaVersion:1,mealName:draft.meal_name||'Meal',category:draft.category||'Meal',countryCode:draft.countryCode||profile.countryCode||DEFAULT_COUNTRY_CODE,rawPrompt:draft.rawPrompt||'',attachments:draft.attachments||[],items:draft.items||[],products:draft.products||[],totals:t,assumptions:draft.assumptions||[],needsClarification:Boolean(draft.needs_clarification),clarifyingQuestion:draft.clarifying_question||'',assessment:draft.assessment||'',quality:draft.quality||'Moderate',model,source:'gemini',analyzedAt:new Date().toISOString()},calories:numOrNull(t.calories),protein:numOrNull(t.protein),carbs:numOrNull(t.carbs),fat:numOrNull(t.fat),fiber:numOrNull(t.fiber),sugar:numOrNull(t.sugar),assessment:draft.assessment||'',quality:draft.quality||'Moderate',source:'gemini'};
    setBusy(true);
    setError('');
    try {
      // Never claim a meal was saved until Firestore confirms the write.
      await saveCloudData(authUser.uid, {profile, weights, meals:[meal]});
      setMeals(prev => [meal, ...prev]);
      setDraft(null);
      setPrompt('');
      clearAttachments();
      setPage('Dashboard');
      setNotice('Meal saved to your cloud account for '+formatLongDate(meal.date)+'.');setLogDate(today());
    } catch (error) {
      setSyncStatus('error');
      setError(error.message || 'Could not save this meal to your cloud account.');
      if (error.code === 'permission-denied') {
        setCloudReady(false);
        await signOut(auth).catch(() => {});
      }
    } finally {
      setBusy(false);
    }
  };
  const beginEditMeal=meal=>{setEditingMealId(meal.id);setEditMealDate(meal.date||today());setEditMealTime(meal.time||'12:00');setEditMealCategory(meal.category||'Meal');setEditMealName(meal.name||'Meal');};
  const saveMealEdits=async()=>{const original=meals.find(item=>String(item.id)===String(editingMealId));if(!original)return;if(!editMealDate||!editMealName.trim()){setError('Choose a date and enter a meal name.');return;}const updated={...original,date:editMealDate,time:editMealTime||'12:00',category:editMealCategory,name:editMealName.trim()};setBusy(true);setError('');try{await saveCloudData(authUser.uid,{profile,weights,meals:[updated]});setMeals(current=>current.map(item=>String(item.id)===String(updated.id)?updated:item));setEditingMealId(null);setNotice('Meal entry updated.');}catch(error){setError(error.message||'Could not update this meal.');}finally{setBusy(false);}};
  const removeMeal=id=>{setMeals(m=>m.filter(x=>x.id!==id));if(authUser&&cloudReady)deleteCloudMeal(authUser.uid,id).catch(error=>{setSyncStatus('error');setAuthError(error.message||'Could not delete this meal from the cloud.');});setNotice('Meal deleted.');};
  const saveProfile=()=>{setEditingProfile(false);setNotice('Your goals have been updated.');};
  const saveWeight=()=>{const n=Number(weightInput||latestWeight?.weight||profile.weight);if(!n||n<25||n>350){setError('Enter a valid weight between 25 and 350 kg.');return;}setWeights(w=>[{date:today(),weight:n},...w.filter(x=>x.date!==today())].sort((a,b)=>b.date.localeCompare(a.date)));setProfile(p=>({...p,weight:n}));setWeightInput('');setNotice('Weight check-in saved.');};
  const exportData=()=>{const data={app:'NutriTrack AI',version:1,exportedAt:new Date().toISOString(),profile,meals,weights};const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`nutritrack-backup-${today()}.json`;a.click();URL.revokeObjectURL(url);setNotice('Backup exported.');};
  const importData=e=>{const file=e.target.files?.[0];if(!file)return;const reader=new FileReader();reader.onload=async()=>{try{const d=JSON.parse(reader.result);if(d.app!=='NutriTrack AI'||!Array.isArray(d.meals)||!d.profile)throw new Error('This does not look like a NutriTrack AI backup.');if(!confirm(`Import ${d.meals.length} meals and replace current profile/history?`))return;const nextWeights=Array.isArray(d.weights)?d.weights:[];if(authUser)await replaceCloudData(authUser.uid,{profile:d.profile,meals:d.meals,weights:nextWeights});setProfile(d.profile);setMeals(d.meals);setWeights(nextWeights);setNotice('Backup imported successfully.');}catch(err){setError(err.message||'Could not read backup file.');}};reader.readAsText(file);e.target.value='';};
  const testConnection=async()=>{
    if(!authUser){setError('Sign in with Google before testing AI.');return;}
    setBusy(true);setError('');
    try{
      const token=await authUser.getIdToken();
      const r=await fetch('/api/ai-status',{method:'POST',headers:{'Authorization':`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({model})});
      const d=await r.json();
      if(!r.ok)throw new Error(d?.error||`Request failed (${r.status})`);
      setNotice('NutriTrack AI service is connected.');
    }catch(e){setError(e.message||'Connection test failed.');}
    finally{setBusy(false);}
  };
  const nav=[['Dashboard',Home],['AI Food Logger',MessageSquareText],['Meal History',History],['Analytics',BarChart3],['Goals',Target],['Billing',Wallet],['Settings',Settings]];
  const displayMeals=showAll?meals:meals.slice(0,5);
  if (authLoading) return <div className="auth-gate"><div className="auth-gate-card"><div className="brand-mark"><Apple size={23}/></div><h1>NutriTrack <span>AI</span></h1><p>Checking your account…</p><LoaderCircle className="spin" size={22}/></div></div>;
  if (authUser && !cloudReady && !accountDeleteError) return <div className="auth-gate"><div className="auth-gate-card"><div className="brand-mark"><Apple size={23}/></div><h1>NutriTrack <span>AI</span></h1>{syncStatus === 'error' ? <><p>We couldn't load your account data. Your account has not been switched to local storage.</p><div className="error-box">{authError || 'Cloud data could not be loaded.'}</div><button className="secondary-btn" onClick={()=>window.location.reload()}>Retry</button></> : <><p>Loading your secure account data…</p><LoaderCircle className="spin" size={22}/></>}</div></div>;
  if (!authUser) return <div className="auth-gate"><div className="auth-gate-card"><div className="brand-mark"><Apple size={23}/></div><div className="setup-step">YOUR DAILY NUTRITION COMPANION</div><h1>NutriTrack <span>AI</span></h1><p>Create an account or sign in to securely save your nutrition profile, meals and progress across devices.</p>{(authError || sessionRevokeError)&&<div className="error-box">{sessionRevokeError || authError}</div>}<button className="primary-btn full-btn" onClick={handleGoogleSignIn} disabled={authLoading||!firebaseConfigured}>{authLoading?<LoaderCircle className="spin" size={17}/>:<ShieldCheck size={17}/>} Continue with Google</button>{!firebaseConfigured&&<small>Sign-in is temporarily unavailable while account services are configured.</small>}<div className="auth-benefits"><span><Check size={14}/> Five free AI demo analyses</span><span><Check size={14}/> Your data saved to your account</span><span><Check size={14}/> Optional three-day premium trial</span></div></div></div>;
  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav?'open':''}`}>
      <div className="brand"><div className="brand-mark"><Apple size={21}/></div><div><strong>NutriTrack <span>AI</span></strong><small>YOUR DAILY NUTRITION</small></div><button className="mobile-close icon-btn" onClick={()=>setMobileNav(false)}><X size={18}/></button></div>
      <div className="nav-label">WORKSPACE</div>
      <nav>{nav.map(([name,Icon])=><button key={name} className={`nav-item ${page===name?'active':''}`} onClick={()=>{if(name==='AI Food Logger')openMealLogger();else setPage(name);setMobileNav(false);}}><Icon size={18}/><span>{name}</span>{name==='AI Food Logger'&&<span className="nav-new">AI</span>}</button>)}</nav>
      <div className="sidebar-bottom"><div className="streak-card"><div className="streak-icon"><Zap size={17}/></div><div><b>Small steps, daily.</b><p>Consistency beats perfection.</p></div></div><button className="profile-mini" onClick={()=>setPage('Goals')}><div className="avatar">{profile.sex==='male'?'Y':'N'}</div><div><b>Your profile</b><small>{profile.weight} kg · {profile.height} cm</small></div><ChevronRight size={16}/></button></div>
    </aside>
    {mobileNav&&<div className="scrim" onClick={()=>setMobileNav(false)}/>}
    <main className="main-area">
      <header className="topbar"><div className="top-left"><button className="icon-btn mobile-menu" onClick={()=>setMobileNav(true)}><Menu size={20}/></button><div><div className="eyebrow">THURSDAY, {new Date().toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'}).toUpperCase()}</div><h1>{page==='Dashboard'?'Your daily overview':page}</h1></div></div><div className="top-actions"><div className="local-pill"><span className="live-dot"/> {authUser ? (syncStatus === 'error' ? 'Cloud issue' : 'Cloud backup') : 'Saved on this device'}</div><button className="icon-btn" title="Settings" onClick={()=>setPage('Settings')}><Settings size={19}/></button><div className="avatar top-avatar">Y</div></div></header>
      <div className="content">
        {page==='Dashboard'&&<>
          <section className="welcome-row"><div><h2>Good day. <span>Let’s make it count.</span></h2><p>A little awareness at every meal adds up.</p></div><button className="primary-btn" onClick={()=>openMealLogger()}><Plus size={17}/> Log a meal</button></section>
          <section className="card weight-progress-card"><div className="section-head"><div><h3>Weight progress</h3><p>Log a check-in and follow your trend over time</p></div><span className="quality-pill">{weightChartData.length} check-ins</span></div><div className="weight-checkin-row"><div><strong>{fmtNutrient(displayedWeight)} kg</strong><small>{latestWeight?'Last logged '+new Date(latestWeight.date+'T00:00:00').toLocaleDateString('en-IN'):'Using your profile weight until your first check-in'}</small></div><div className="weight-entry dashboard-weight-entry"><input aria-label="Weight in kilograms" type="number" min="25" max="350" step="0.1" placeholder={String(displayedWeight)} value={weightInput===""?String(displayedWeight):weightInput} onChange={e=>setWeightInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')saveWeight();}}/><button className="primary-btn" onClick={saveWeight}><Scale size={16}/> Check in</button></div></div>{weightChartData.length>=1?<div className="weight-chart-wrap"><ResponsiveContainer width="100%" height="100%"><AreaChart data={weightChartData} margin={{top:8,right:8,left:-20,bottom:0}}><defs><linearGradient id="weightFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#a7d96b" stopOpacity={.22}/><stop offset="95%" stopColor="#a7d96b" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#292e27" strokeDasharray="3 5" vertical={false}/><XAxis dataKey="label" axisLine={false} tickLine={false} tick={{fill:'#858d7e',fontSize:10}}/><YAxis domain={['dataMin - 2','dataMax + 2']} axisLine={false} tickLine={false} tick={{fill:'#858d7e',fontSize:10}}/><Tooltip formatter={value=>[Number(value).toFixed(1)+' kg','Weight']} contentStyle={{background:'#20251e',border:'1px solid #343c30',borderRadius:10,color:'#f4f5ef'}}/><Area type="monotone" dataKey="weight" stroke="#a7d96b" strokeWidth={2.5} fill="url(#weightFill)" dot={{r:4,fill:'#a7d96b',stroke:'#171d14',strokeWidth:2}}/></AreaChart></ResponsiveContainer></div>:<p className="field-help">{'Your weight graph will appear after your first check-in; your profile weight is used until then.'}</p>}</section>
          <section className="stats-grid">
            <div className="card calorie-card"><div className="card-head"><span>CALORIES CONSUMED</span><div className="metric-icon orange"><Flame size={17}/></div></div><div className="calorie-main"><div><strong>{fmt(totals.calories)}</strong><small>kcal eaten today</small></div><div className="ring" style={{'--progress':`${progress}%`}}><div><b>{Math.round(progress)}%</b><small>of goal</small></div></div></div><div className="progress-track"><span style={{width:`${progress}%`}}/></div><div className="card-foot"><span>Daily goal <b>{fmt(targets.calories)} kcal</b></span><span className={remaining>=0?'green-text':'orange-text'}>{fmt(Math.abs(remaining))} {remaining>=0?'remaining':'over'}</span></div></div>
            <div className="card macro-card"><div className="card-head"><span>MACRONUTRIENTS</span><div className="metric-icon green"><Activity size={17}/></div></div><div className="macro-list">{[['Protein',totals.protein,targets.protein,'blue'],['Carbs',totals.carbs,targets.carbs,'yellow'],['Fat',totals.fat,targets.fat,'purple']].map(([n,v,g,c])=><div className="macro-row" key={n}><div className="macro-label"><span>{n}</span><b>{fmt(v)} <small>/ {fmt(g)}g</small></b></div><div className="progress-track"><i className={c} style={{width:`${Math.min(100,v/g*100)}%`}}/></div></div>)}</div><div className="macro-note"><Leaf size={14}/> Protein target supports muscle maintenance.</div></div>
            <div className="card goal-card"><div className="card-head"><span>YOUR WEIGHT GOAL</span><div className="metric-icon violet"><Target size={17}/></div></div><div className="weight-pair"><div><strong>{profile.weight}<small> kg</small></strong><span>Current</span></div><ArrowDownRight className="goal-arrow" size={22}/><div><strong>{profile.targetWeight}<small> kg</small></strong><span>Target</span></div></div><div className="goal-divider"/><div className="goal-bottom"><span>{profile.goal==='lose'?'Weight loss':profile.goal==='gain'?'Weight gain':'Maintenance'} plan</span><button className="text-btn" onClick={()=>setPage('Goals')}>View goals <ChevronRight size={14}/></button></div></div>
          </section>
          <section className="card daily-nutrient-card"><div className="section-head"><div><h3>Daily nutrient details</h3><p>Micronutrients and other nutrients against available daily references</p></div><span className="quality-pill">{dailyNutrientRows.length} tracked</span></div>{dailyNutrientRows.length===0?<p className="field-help">Log meals with detailed nutrient estimates to see your daily intake here.</p>:<div className="daily-nutrient-grid">{dailyNutrientRows.map(item=>{const target=item.reference?.value;const percent=target&&item.consumed!==null?Math.min(100,item.consumed/target*100):null;return <div className="daily-nutrient-item" key={item.key}><div className="daily-nutrient-heading"><b>{item.label}</b><span>{item.consumed===null?'—':fmtNutrient(item.consumed)+' '+item.unit}{item.reference?' / '+fmtNutrient(target)+' '+item.unit:''}</span></div>{item.reference&&item.consumed!==null&&<div className="progress-track"><i style={{width:percent+'%'}}/></div>}<small>{item.reference?(item.reference.kind==='upper-limit'?'Upper limit · ':item.reference.kind==='upper-limit-proxy'?'Guideline proxy · ':'Daily reference · ')+item.reference.label:(item.key==='total_sugars_g'?'No target shown: total sugars include naturally occurring sugars; WHO guidance applies to free sugars.':'No established daily target configured')}</small>{item.consumed===null&&<small>No nutrient values recorded yet</small>}{item.knownMeals>0&&<small>Known in {item.knownMeals} of {item.mealCount} logged meals</small>}</div>})}</div>}<small className="trend-disclaimer">Daily reference values are guidance, not personalized medical limits. Meal logging may be incomplete, and missing nutrient estimates are excluded rather than counted as zero. For India, available adult references use ICMR–NIN 2020 values; other nutrients may have no configured reference.</small></section>
          <section className="dashboard-grid"><div className="card chart-card"><div className="section-head"><div><h3>Calorie overview</h3><p>Your intake over the last 7 days</p></div><span className="chart-legend"><i/> Calories</span></div><div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><AreaChart data={dashboardChartData} margin={{top:12,right:4,left:-20,bottom:0}}><defs><linearGradient id="calFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#a7d96b" stopOpacity={.25}/><stop offset="95%" stopColor="#a7d96b" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#292e27" strokeDasharray="3 5" vertical={false}/><XAxis dataKey="weekdayLabel" axisLine={false} tickLine={false} tick={{fill:'#858d7e',fontSize:11}} dy={10}/><YAxis axisLine={false} tickLine={false} tick={{fill:'#858d7e',fontSize:10}}/><Tooltip contentStyle={{background:'#20251e',border:'1px solid #343c30',borderRadius:10,color:'#f4f5ef'}}/><Area type="monotone" dataKey="calories" stroke="#a7d96b" strokeWidth={2.5} fill="url(#calFill)"/></AreaChart></ResponsiveContainer></div><div className="chart-bottom"><span>Daily target</span><b>{fmt(targets.calories)} kcal</b></div></div>
            <div className="card quick-card"><div className="section-head"><div><h3>Quick actions</h3><p>Keep your routine moving</p></div><MoreHorizontal size={18} className="muted"/></div><button className="quick-action" onClick={()=>openMealLogger()}><div className="quick-icon green"><MessageSquareText size={18}/></div><div><b>Log a meal with AI</b><small>Describe what you ate</small></div><ChevronRight size={17}/></button><button className="quick-action" onClick={()=>setPage('Goals')}><div className="quick-icon violet"><Scale size={18}/></div><div><b>Update your weight</b><small>Keep your progress current</small></div><ChevronRight size={17}/></button><button className="quick-action" onClick={()=>setPage('Analytics')}><div className="quick-icon orange"><BarChart3 size={18}/></div><div><b>Review your trends</b><small>See your nutrition patterns</small></div><ChevronRight size={17}/></button></div></section>
          <section className="card recent-card"><div className="section-head"><div><h3>Recent meals</h3><p>Your latest food entries</p></div><button className="text-btn" onClick={()=>setPage('Meal History')}>View history <ChevronRight size={14}/></button></div>{displayMeals.length===0?<EmptyState icon={Utensils} title="No meals logged yet" desc="Your meals will appear here once you start tracking." action="Log your first meal" onClick={()=>openMealLogger()}/>:<div className="meal-list">{displayMeals.map(m=><MealRow key={m.id} meal={m} onDelete={removeMeal} onSelect={id=>{setSelectedMealId(id);setPage('Meal Details');}}/>)}</div>}</section>
        </>}
        {page==='AI Food Logger'&&<><div className="page-intro"><div className="ai-badge"><Sparkles size={14}/> GEMINI-POWERED MEAL ANALYSIS</div><h2>What did you eat?</h2><p>Describe your meal naturally. NutriTrack will estimate the nutrition and explain the meal quality.</p></div><div className="logger-layout"><div className="card logger-card"><div className="logger-top"><div className="logger-icon"><Sparkles size={20}/></div><div><b>AI meal assistant</b><small>Nutrition estimates, made simple</small></div><span className="secure-label"><ShieldCheck size={13}/> Private log</span></div>{access?.status === 'trialing' || access?.status === 'active' ? <div className="field-help">{usageLoading?'Loading AI usage…':aiUsage?`AI analyses: ${aiUsage.daily.used}/${aiUsage.daily.limit} today · ${aiUsage.monthly.used}/${aiUsage.monthly.limit} this month`:'AI usage information is temporarily unavailable.'}</div> : <div className="demo-meter"><b>{demoUsage?.remaining ?? '—'} of 5 free demo analyses remaining</b><small>Try NutriTrack before starting your card-verified 3-day trial.</small></div>}<><div className="logger-date-row"><label className="field-label" htmlFor="meal-log-date">LOG MEAL FOR</label><input id="meal-log-date" type="date" value={logDate} max={today()} onChange={event=>{setLogDate(event.target.value||today());setDraft(null);}} disabled={busy||!!draft}/><small>Defaults to today. Choose an earlier date to add this meal to your past diary.</small></div><label className="field-label">MEAL TYPE</label><div className="meal-types">{['Breakfast','Lunch','Dinner','Snack'].map(x=><button key={x} className={category===x?'selected':''} onClick={()=>setCategory(x)}>{x==='Breakfast'?<Coffee size={15}/>:x==='Snack'?<Apple size={15}/>:<Utensils size={15}/>} {x}</button>)}</div><label className="field-label" htmlFor="meal-prompt">DESCRIBE YOUR MEAL</label><textarea id="meal-prompt" value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="Describe your meal, portions and cooking method — or add photos below..." rows={5}/></><div className="attachment-toolbar"><div className="attachment-actions"><label className="attachment-picker"><Plus size={15}/><span>Upload photo</span><small>{attachments.length}/5</small><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handleAttachmentSelection} disabled={busy||!!draft||attachments.length>=5}/></label><label className="attachment-picker mobile-only"><Camera size={15}/><span>Take photo</span><input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={handleAttachmentSelection} disabled={busy||!!draft||attachments.length>=5}/></label><button type="button" className="secondary-btn desktop-only" onClick={()=>{setMealPhotoCameraError('');setMealPhotoCameraActive(value=>!value);}} disabled={busy||!!draft||attachments.length>=5}>{mealPhotoCameraActive?'Close camera':'Take photo'}</button></div><small>JPEG, PNG or WebP · up to 5 photos.</small>{mealPhotoCameraActive&&<div className="meal-camera-panel"><video ref={mealPhotoVideoRef} className="camera-preview" autoPlay muted playsInline/><button type="button" className="primary-btn" onClick={captureMealPhoto}>Capture photo</button></div>}{mealPhotoCameraError&&<div className="error-box">{mealPhotoCameraError}</div>}</div>{attachments.length>0&&<div className="photo-type-picker"><b>Choose a type for each photo</b><small>Select a card and choose how Gemini should interpret it. Add an optional caption to each photo.</small><div className="photo-type-card-grid">{attachments.map(item=><div key={item.previewUrl} className={'photo-type-card '+(selectedPhotoId===item.previewUrl?'active':'')}><div className="photo-type-card-top"><button type="button" className="photo-type-card-select" onClick={()=>setSelectedPhotoId(item.previewUrl)} aria-pressed={selectedPhotoId===item.previewUrl}><img src={item.previewUrl} alt={item.file.name}/><span title={item.file.name}>{item.file.name}</span><small>{item.type==='food'?'Food photo':item.type==='barcode'?'Product barcode':'Choose a type'}</small></button><button type="button" className="icon-btn photo-remove-btn" onClick={()=>removeAttachment(item.previewUrl)} disabled={busy||!!draft} aria-label={"Remove "+item.file.name}><X size={14}/></button></div><div className="photo-type-card-options"><button type="button" className={item.type==='food'?'selected':''} aria-pressed={item.type==='food'} onClick={()=>{setSelectedPhotoId(item.previewUrl);setAttachments(current=>current.map(photo=>photo.previewUrl===item.previewUrl?{...photo,type:'food'}:photo));setDraft(null);}}>Food photo</button><button type="button" className={item.type==='barcode'?'selected':''} aria-pressed={item.type==='barcode'} onClick={()=>{setSelectedPhotoId(item.previewUrl);setAttachments(current=>current.map(photo=>photo.previewUrl===item.previewUrl?{...photo,type:'barcode'}:photo));setDraft(null);}}>Product barcode</button></div><textarea className="photo-caption" rows={2} placeholder="Optional caption for this photo…" aria-label={"Optional caption for "+item.file.name} value={item.caption||""} onChange={event=>setAttachments(current=>current.map(photo=>photo.previewUrl===item.previewUrl?{...photo,caption:event.target.value}:photo))} disabled={busy||!!draft}/></div>)}</div></div>}{error&&<div className="error-box"><X size={15}/>{error}</div>}<button className="primary-btn full-btn" onClick={analyzeMeal} disabled={busy||attachments.some(item=>!item.type)||(!prompt.trim()&&attachments.length===0)||(access?.status !== 'trialing' && access?.status !== 'active' && !!demoUsage && demoUsage.remaining<=0)||((access?.status === 'trialing'||access?.status === 'active')&&!!aiUsage&&(aiUsage.daily.remaining<=0||aiUsage.monthly.remaining<=0))}>{busy?<><LoaderCircle className="spin" size={17}/> Analysing...</>:<><Sparkles size={17}/> Analyse photos & meal</>}</button><div className="privacy-note"><ShieldCheck size={14}/> Your selected photo and optional caption are sent through NutriTrack’s Worker to Gemini. Product identification uses Google Search grounding when available. Original photos are not retained; only attachment metadata and captions are saved with the meal.</div></div><div className="card tips-card"><div className="tips-icon"><Zap size={18}/></div><h3>Get better estimates</h3><ul><li>Mention the number of pieces or serving size.</li><li>Include oil, ghee, butter or sauces when you can.</li><li>Say whether food was homemade or restaurant-prepared.</li></ul><div className="example-prompt"><small>EXAMPLE PROMPT</small><p>“2 homemade chapatis, 1 cup dal tadka with 1 tsp ghee, and a small bowl of cucumber raita.”</p></div></div></div>{draft&&<div className="card draft-card"><div className="section-head"><div><div className="ai-badge"><Sparkles size={13}/> AI ESTIMATE</div><h3>{draft.meal_name||'Meal breakdown'}</h3><p>Review the estimate before saving.</p></div><button className="icon-btn" onClick={()=>setDraft(null)}><X size={18}/></button></div>{draft.needs_clarification&&<div className="warning-box"><CircleHelp size={16}/><div><b>One detail could improve accuracy</b><p>{draft.clarifying_question}</p></div></div>}<div className="draft-total"><strong>{draft.totals?.calories==null?'—':fmt(draft.totals.calories)}</strong><span>kcal estimated</span><span className="quality-pill">{draft.quality||'Estimated'}</span></div><div className="draft-macros">{[['Protein',draft.totals?.protein,'blue'],['Carbs',draft.totals?.carbs,'yellow'],['Fat',draft.totals?.fat,'purple'],['Fibre',draft.totals?.fiber,'green']].map(([n,v,c])=><div key={n}><span>{n}</span><b>{v==null?'—':fmt(v)+'g'}</b></div>)}</div><div className="draft-nutrition-action"><button type="button" className="text-btn" onClick={()=>setShowDraftNutrition(true)}>View full nutrition details <ChevronRight size={14}/></button></div>{showDraftNutrition&&<div className="modal-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)setShowDraftNutrition(false);}}><section className="nutrition-modal" role="dialog" aria-modal="true" aria-labelledby="draft-nutrition-title"><div className="section-head"><div><h3 id="draft-nutrition-title">Full nutrition breakdown</h3><p>Available nutrient estimates for this meal</p></div><button type="button" className="icon-btn" onClick={()=>setShowDraftNutrition(false)} aria-label="Close nutrition details"><X size={18}/></button></div><div className="nutrition-modal-grid">{NUTRIENTS.map(([key,label,unit,group])=>{const entry=draft.nutrition?.nutrients?.[key];const value=entry?.value??null;return <div className="detail-nutrient" key={key}><span>{label}</span><b>{value==null?'Not available':fmtNutrient(value)+' '+(entry?.unit||unit)}</b><small>{value==null?'Not estimated':entry?.status==='sourced'?'Sourced':entry?.status==='estimated'?'AI estimate':'Available'}</small></div>})}</div><small className="trend-disclaimer">Values are estimates unless marked as sourced. Missing values are not treated as zero.</small></section></div>}<div className="food-breakdown">{(draft.items||[]).map((it,i)=><div className="food-line" key={i}><div><b>{it.name}</b><small>{it.protein==null?'—':fmt(it.protein)}g protein · {it.carbs==null?'—':fmt(it.carbs)}g carbs · {it.fat==null?'—':fmt(it.fat)}g fat</small></div><strong>{fmt(it.calories)} <small>kcal</small></strong></div>)}</div>{(draft.products||[]).length>0&&<div className="product-review-list"><h4>Packaged products identified</h4>{draft.products.map((product,index)=><div className="product-review-item" key={index}><b>{product.name}</b><small>{[product.brand,product.packageSize,product.barcode].filter(Boolean).join(' · ')}</small><small>{product.ingredients||'Ingredients not available'}</small><small>Allergens: {product.allergens?.join(', ')||'Not identified'}</small><small>Confidence: {product.confidence||'unverified'} · {product.nutritionBasis||'Nutrition basis unknown'}</small>{(product.sources||[]).map((source,sourceIndex)=><a key={source.url||sourceIndex} href={source.url} target="_blank" rel="noreferrer">{source.title||source.url}</a>)}{(product.warnings||[]).map((warning,warningIndex)=><small key={warningIndex}>{warning}</small>)}</div>)}</div>}<div className="assessment"><div><HeartPulse size={17}/> Meal quality assessment</div><p>{draft.assessment}</p>{draft.assumptions?.length>0&&<small>Assumptions: {draft.assumptions.join('; ')}</small>}</div><div className="draft-actions"><button className="secondary-btn" onClick={()=>setDraft(null)}>Discard</button><button className="primary-btn" onClick={saveMeal}><Check size={17}/> Save meal to diary</button></div></div>}</>}
        {page==='Meal Details'&&selectedMeal&&<><div className="page-intro"><button className="text-btn" onClick={()=>setPage('Meal History')}><ChevronDown size={14}/> Back to food diary</button><h2>{selectedMeal.name}</h2><p>{formatLongDate(selectedMeal.date)} · {selectedMeal.time} · {selectedMeal.category} · {selectedMeal.countryCode||selectedMeal.analysisSnapshot?.countryCode||profile.countryCode||DEFAULT_COUNTRY_CODE}</p><div className="detail-action-row"><button className="secondary-btn" onClick={()=>beginEditMeal(selectedMeal)}><Pencil size={15}/> Edit entry</button><button className="primary-btn small-btn" onClick={()=>{setLogDate(selectedMeal.date||today());setDraft(null);setPrompt('');clearAttachments();setPage('AI Food Logger');}}><Plus size={15}/> Log another meal for this date</button></div></div>{editingMealId===selectedMeal.id&&<div className="card meal-edit-card"><div className="section-head"><div><h3>Edit meal entry</h3><p>Update its diary date and basic details. Nutrition values remain from the saved analysis.</p></div><button className="icon-btn" onClick={()=>setEditingMealId(null)}><X size={17}/></button></div><div className="meal-edit-fields"><label><span className="field-label">DATE</span><input type="date" max={today()} value={editMealDate} onChange={event=>setEditMealDate(event.target.value)}/></label><label><span className="field-label">MEAL NAME</span><input value={editMealName} onChange={event=>setEditMealName(event.target.value)}/></label><label><span className="field-label">MEAL TYPE</span><select value={editMealCategory} onChange={event=>setEditMealCategory(event.target.value)}>{['Breakfast','Lunch','Dinner','Snack','Meal'].map(value=><option key={value}>{value}</option>)}</select></label><label><span className="field-label">TIME</span><input type="time" value={editMealTime} onChange={event=>setEditMealTime(event.target.value)}/></label></div><button className="primary-btn" onClick={saveMealEdits} disabled={busy}><Check size={16}/> Save changes</button></div>}<div className="card detail-card"><div className="section-head"><div><h3>Nutrition overview</h3><p>Saved analysis snapshot · schema v{selectedMeal.nutrition?.schemaVersion||'legacy'}</p></div><span className="quality-pill">{selectedMeal.quality||'Logged'}</span></div><div className="detail-nutrient-grid">{NUTRIENTS.map(([key,label,unit,group])=>{const entry=getMealNutrientEntry(selectedMeal,key,unit);return <div className="detail-nutrient" key={key}><span>{label}</span><b>{entry?.value===null||entry?.value===undefined?'Not available':`${fmt(entry.value)} ${entry.unit||unit}`}</b><small>{entry?.status==='estimated'?'AI estimate':entry?.status==='sourced'?(entry?.source||'Sourced data'):'Unavailable'}</small></div>})}</div></div><div className="card detail-card"><h3>Food items and portions</h3>{(selectedMeal.items||selectedMeal.analysisSnapshot?.items||[]).length===0?<p className="field-help">No itemized breakdown was saved for this older meal.</p>:(selectedMeal.items||selectedMeal.analysisSnapshot?.items||[]).map((item,index)=><div className="detail-food" key={index}><b>{item.name||'Food item'}</b><small>{item.calories==null?'—':fmt(item.calories)+' kcal'} · {item.protein==null?'—':fmt(item.protein)+'g protein'} · {item.carbs==null?'—':fmt(item.carbs)+'g carbs'} · {item.fat==null?'—':fmt(item.fat)+'g fat'}</small>{item.nutrition?.nutrients&&<div className="detail-mini-nutrients">{NUTRIENTS.filter(([key])=>item.nutrition.nutrients[key]?.value!==null&&item.nutrition.nutrients[key]?.value!==undefined).map(([key,label,unit])=><span key={key}>{label}: {fmt(item.nutrition.nutrients[key].value)} {item.nutrition.nutrients[key].unit||unit}</span>)}</div>}</div>)}</div>{(selectedMeal.analysisSnapshot?.attachments||[]).length>0&&<div className="card detail-card"><h3>Photos used for this analysis</h3>{selectedMeal.analysisSnapshot.attachments.map((item,index)=><div className="detail-food" key={index}><b>{item.name||"Meal photo"}</b><small>{item.mimeType||"Image"} · {Math.round((item.originalSize||0)/1024)} KB · Original photo was not retained</small>{item.caption&&<small>Caption: {item.caption}</small>}</div>)}</div>}{selectedMealProducts.length>0&&<div className="card detail-card"><h3>Product identification & provenance</h3>{selectedMealProducts.map((product,index)=><div className="detail-food" key={index}><b>{product.brand?product.brand+' · ':''}{product.name}</b>{product.barcode&&<small>Barcode: {product.barcode}</small>}<small>{[product.packageSize,product.manufacturer,product.market].filter(Boolean).join(' · ')}</small><small>Nutrition basis: {product.nutritionBasis||'Not established'} · Confidence: {product.confidence||'Unverified'}</small>{product.ingredients&&<p className="detail-assessment">Ingredients: {product.ingredients}</p>}{product.allergens?.length>0&&<small>Allergens: {product.allergens.join(', ')}</small>}<small>Retrieved: {product.retrievedAt?new Date(product.retrievedAt).toLocaleString():'Not recorded'}</small>{(product.sources||[]).map((source,i)=><a key={source.url||i} href={source.url} target="_blank" rel="noreferrer">{source.title||source.url}</a>)}{(product.warnings||[]).map((warning,i)=><small key={i}>{warning}</small>)}</div>)}</div>}<div className="card detail-card"><h3>Assessment and assumptions</h3><p className="detail-assessment">{selectedMeal.assessment||selectedMeal.analysisSnapshot?.assessment||'No assessment was saved.'}</p>{(selectedMeal.analysisSnapshot?.assumptions||[]).length>0&&<><b className="detail-subhead">Assumptions</b><ul className="detail-list">{selectedMeal.analysisSnapshot.assumptions.map((item,index)=><li key={index}>{item}</li>)}</ul></>}{selectedMeal.analysisSnapshot?.needsClarification&&<div className="warning-box"><CircleHelp size={15}/>{selectedMeal.analysisSnapshot.clarifyingQuestion||'The analysis indicated that a clarification could improve accuracy.'}</div>}{selectedMeal.analysisSnapshot?.rawPrompt&&<><b className="detail-subhead">Original description</b><p className="detail-prompt">{selectedMeal.analysisSnapshot.rawPrompt}</p></>}<small className="field-help">Nutritional values are estimates unless explicitly marked as sourced. Unavailable values are not treated as zero.</small></div></>}
        {page==='Meal History'&&<><div className="page-intro"><h2>Your food diary</h2><p>Browse meals grouped by date, filter a time range, and revisit any saved analysis.</p></div><div className="card history-card"><div className="section-head"><div><h3>Meal history</h3><p>{filteredHistoryMeals.length} of {meals.length} meals shown</p></div><button className="primary-btn small-btn" onClick={()=>openMealLogger()}><Plus size={16}/> Add meal</button></div><div className="history-filter-row"><label><span className="field-label">DATE RANGE</span><select value={historyRange} onChange={event=>setHistoryRange(event.target.value)}><option value="all">All time</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option><option value="custom">Custom range</option></select></label>{historyRange==='custom'&&<><label><span className="field-label">FROM</span><input type="date" value={historyStart} max={historyEnd||today()} onChange={event=>setHistoryStart(event.target.value)}/></label><label><span className="field-label">TO</span><input type="date" value={historyEnd} min={historyStart||undefined} max={today()} onChange={event=>setHistoryEnd(event.target.value||today())}/></label></>}</div>{meals.length===0?<EmptyState icon={History} title="Your diary is empty" desc="Start by logging your first meal with AI." action="Log a meal" onClick={()=>openMealLogger()}/>:historyGroups.length===0?<div className="trend-empty"><b>No meals in this date range</b><small>Try a wider range or choose another date.</small></div>:<div className="history-day-list">{historyGroups.map(([date,dayMeals])=><section className="history-day" key={date}><div className="history-day-heading"><div><h3>{formatLongDate(date)}</h3><small>{dayMeals.length} {dayMeals.length===1?'meal':'meals'}</small></div><div><b>{fmt(dayMeals.reduce((sum,meal)=>sum+(Number(meal.calories)||0),0))} kcal</b><small>known calorie total</small></div></div><div className="meal-list">{dayMeals.sort((a,b)=>(a.time||'').localeCompare(b.time||'')).map(meal=><MealRow key={meal.id} meal={meal} onDelete={removeMeal} onSelect={id=>{setSelectedMealId(id);setPage('Meal Details');}}/>)}</div></section>)}</div>}</div></>}
        {page==='Analytics'&&<><div className="page-intro"><h2>Your nutrition insights</h2><p>Look beyond individual meals and understand your habits over time.</p></div><div className="stats-grid analytics-stats"><StatCard icon={Flame} label="TODAY'S INTAKE" value={`${fmt(totals.calories)} kcal`} sub={`${Math.round(progress)}% of daily goal`} color="orange"/><StatCard icon={Activity} label="PROTEIN TODAY" value={`${fmt(totals.protein)} g`} sub={`Target ${targets.protein} g`} color="green"/><StatCard icon={CalendarDays} label="MEALS LOGGED" value={todayMeals.length} sub="Today" color="violet"/></div><div className="card chart-card analytics-chart"><div className="analytics-range-controls"><div className="range-preset-row"><label><span className="field-label">TIME RANGE</span><select value={calorieRange} onChange={event=>setCalorieRange(event.target.value)}><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option><option value="1y">Last 12 months</option><option value="all">All recorded data</option><option value="custom">Custom dates</option></select></label><label><span className="field-label">GROUP BY</span><select value={caloriePeriod} onChange={event=>setCaloriePeriod(event.target.value)}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label></div>{calorieRange==='custom'&&<div className="range-date-inputs"><label><span className="field-label">START DATE</span><input type="date" value={calorieStart} max={calorieEnd||today()} onChange={event=>setCalorieStart(event.target.value)}/></label><label><span className="field-label">END DATE</span><input type="date" value={calorieEnd} min={calorieStart||undefined} max={today()} onChange={event=>setCalorieEnd(event.target.value||today())}/></label></div>}<small>Applies to the calorie chart only · {formatLongDate(calorieStartDate)} – {formatLongDate(calorieEndDate)}</small></div><div className="section-head"><div><h3>Calorie intake over time</h3><p>{caloriePeriod==='daily'?'Daily totals':caloriePeriod==='weekly'?'Weekly totals':'Monthly totals'} · selected date range</p></div><span className="chart-legend"><i/> Calories</span></div><div className="chart-wrap tall"><ResponsiveContainer width="100%" height="100%"><AreaChart data={calorieChartData} margin={{top:12,right:10,left:-18,bottom:0}}> <defs><linearGradient id="anaFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#a7d96b" stopOpacity={.25}/><stop offset="95%" stopColor="#a7d96b" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#292e27" strokeDasharray="3 5" vertical={false}/><XAxis dataKey="label" axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} tick={{fill:'#858d7e',fontSize:12}} dy={10}/> <YAxis axisLine={false} tickLine={false} tick={{fill:'#858d7e',fontSize:11}}/><Tooltip contentStyle={{background:'#20251e',border:'1px solid #343c30',borderRadius:10,color:'#f4f5ef'}}/><Area type="monotone" dataKey="calories" stroke="#a7d96b" strokeWidth={2.5} fill="url(#anaFill)"/></AreaChart></ResponsiveContainer></div></div><div className="card chart-card nutrient-trend-card"><div className="section-head"><div><h3>Micronutrient & nutrient trends</h3><p>Observed values from saved meals, with data coverage shown</p></div></div><div className="analytics-range-controls nutrient-range-controls"><div className="range-preset-row"><label><span className="field-label">TIME RANGE</span><select value={nutrientRange} onChange={event=>setNutrientRange(event.target.value)}><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option><option value="1y">Last 12 months</option><option value="all">All recorded data</option><option value="custom">Custom dates</option></select></label><label><span className="field-label">GROUP BY</span><select value={nutrientPeriod} onChange={event=>setNutrientPeriod(event.target.value)}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label></div>{nutrientRange==='custom'&&<div className="range-date-inputs"><label><span className="field-label">START DATE</span><input type="date" value={nutrientStart} max={nutrientEnd||today()} onChange={event=>setNutrientStart(event.target.value)}/></label><label><span className="field-label">END DATE</span><input type="date" value={nutrientEnd} min={nutrientStart||undefined} max={today()} onChange={event=>setNutrientEnd(event.target.value||today())}/></label></div>}<small>Applies to the nutrient chart only · {formatLongDate(nutrientStartDate)} – {formatLongDate(nutrientEndDate)}</small></div><div className="trend-controls"><label><span className="field-label">NUTRIENT</span><select value={trendNutrient} onChange={event=>setTrendNutrient(event.target.value)}>{['energy','macros','fats','carbohydrates','minerals','vitamins','other'].map(group=><optgroup key={group} label={({energy:'Energy',macros:'Macronutrients',fats:'Fats & cholesterol',carbohydrates:'Fibre & sugars',minerals:'Minerals',vitamins:'Vitamins',other:'Other nutrients'})[group]}>{NUTRIENTS.filter(item=>item[3]===group).map(([key,label,unit])=><option key={key} value={key}>{label} ({unit})</option>)}</optgroup>)}</select></label></div>{nutrientTrend.length===0?<div className="trend-empty"><b>No meal data yet</b><small>Save meals with available nutrient information to build this trend.</small></div>:<>{trendReference&&<div className="trend-reference"><div><b>{trendReference.kind==='upper-limit'?'Public-health upper limit':'Daily reference value'}</b><span>{trendReference.label}: {trendReference.value} {trendReference.unit}</span><small>{nutrientPeriod==='daily'?'For context only; food logging may be incomplete.':'Daily benchmark shown for context; the selected chart buckets are '+nutrientPeriod+' totals and are not directly comparable.'}</small></div><a href={trendReference.sourceUrl} target="_blank" rel="noreferrer">Source: {trendReference.source}</a></div>}<div className="trend-coverage"><div><b>{latestTrend?Math.round(latestTrend.coverage*100):0}%</b><small>coverage in latest period</small></div><div><b>{latestTrend?.knownMeals||0} / {latestTrend?.mealCount||0}</b><small>meals with known {trendMeta[0].toLowerCase()} values</small></div><div><b>{latestTrend?.observedTotal==null?'—':Number(latestTrend.observedTotal.toFixed(2))+' '+trendMeta[1]}</b><small>known-value subtotal only</small></div></div><div className="chart-wrap tall"><ResponsiveContainer width="100%" height="100%"><AreaChart data={nutrientTrend} margin={{top:12,right:10,left:-18,bottom:0}}><defs><linearGradient id="nutrientFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#8bbd70" stopOpacity={.25}/><stop offset="95%" stopColor="#8bbd70" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#292e27" strokeDasharray="3 5" vertical={false}/><XAxis dataKey="label" axisLine={false} tickLine={false} tick={{fill:'#858d7e',fontSize:11}} dy={10}/><YAxis axisLine={false} tickLine={false} tick={{fill:'#858d7e',fontSize:11}}/><Tooltip contentStyle={{background:'#20251e',border:'1px solid #343c30',borderRadius:10,color:'#f4f5ef'}} formatter={(value,name,props)=>[value==null?'No known values':Number(value).toFixed(2)+' '+trendMeta[1], 'Known-value subtotal']} labelFormatter={label=>{const item=nutrientTrend.find(row=>row.label===label);return item?label+' · '+Math.round(item.coverage*100)+'% coverage':label}}/><Area type="monotone" dataKey="observedTotal" stroke="#a7d96b" strokeWidth={2.5} fill="url(#nutrientFill)" connectNulls={false}/></AreaChart></ResponsiveContainer></div><small className="trend-disclaimer">These are partial observed subtotals, not complete daily intake totals or adequacy scores. Unknown nutrients are excluded, never treated as zero. Coverage is the share of logged meals with a known value.</small></>}</div><div className="card insight-card"><div className="insight-icon"><Sparkles size={18}/></div><div><b>Build a useful baseline</b><p>Log meals consistently for at least 7–14 days. Your trend data will become more informative as you build a history.</p></div></div></>}
        {page==='Goals'&&<><div className="page-intro"><h2>Your goals, your pace</h2><p>Set a realistic target. Your daily nutrition budget updates automatically.</p></div><div className="goals-layout"><div className="card goal-form"><div className="section-head"><div><h3>Personal profile & goals</h3><p>Used to estimate your energy needs</p></div><button className="text-btn" onClick={()=>setEditingProfile(!editingProfile)}>{editingProfile?'Cancel':'Edit details'}</button></div><div className="profile-grid"><NumberField label="Age" value={profile.age} suffix="years" disabled={!editingProfile} onChange={v=>setProfile(p=>({...p,age:+v}))}/><NumberField label="Height" value={profile.height} suffix="cm" disabled={!editingProfile} onChange={v=>setProfile(p=>({...p,height:+v}))}/><NumberField label="Current weight" value={profile.weight} suffix="kg" disabled={!editingProfile} onChange={v=>setProfile(p=>({...p,weight:+v}))}/><NumberField label="Target weight" value={profile.targetWeight} suffix="kg" disabled={!editingProfile} onChange={v=>setProfile(p=>({...p,targetWeight:+v}))}/><label className="number-field"><span>Sex for calorie & reference estimates</span><select value={profile.sex||'male'} disabled={!editingProfile} onChange={e=>setProfile(p=>({...p,sex:e.target.value}))}><option value="male">Male</option><option value="female">Female</option></select></label></div><CountryField value={profile.countryCode||DEFAULT_COUNTRY_CODE} disabled={!editingProfile} onChange={countryCode=>setProfile(p=>({...p,countryCode}))}/>{editingProfile&&<button className="primary-btn" onClick={saveProfile}>Save profile</button>}<div className="form-divider"/><label className="field-label">YOUR OBJECTIVE</label><div className="goal-options">{[['lose','Lose weight',ArrowDownRight],['maintain','Maintain',Scale],['gain','Gain weight',ArrowUpRight]].map(([v,l,I])=><button key={v} className={profile.goal===v?'chosen':''} onClick={()=>setProfile(p=>({...p,goal:v}))}><I size={18}/><b>{l}</b></button>)}</div><label className="field-label">ACTIVITY LEVEL (used for calorie expenditure estimates)</label><select value={profile.activity} onChange={e=>setProfile(p=>({...p,activity:e.target.value}))}><option value="sedentary">Sedentary – little or no exercise</option><option value="light">Light – exercise 1–3 days/week</option><option value="moderate">Moderate – exercise 3–5 days/week</option><option value="high">Very active – hard exercise most days</option></select>{profile.goal!=='maintain'&&<><label className="field-label">DESIRED WEEKLY CHANGE</label><div className="pace-options">{[0.25,0.5,0.75].map(v=><button key={v} className={profile.pace===v?'chosen':''} onClick={()=>setProfile(p=>({...p,pace:v}))}><b>{v} kg</b><small>per week</small></button>)}</div></>}</div><div className="goals-side"><div className="card target-card"><div className="metric-icon green"><Target size={18}/></div><span>ESTIMATED DAILY CALORIE TARGET</span><strong>{fmt(targets.calories)}</strong><small>kcal per day</small><div className="target-row"><span>Estimated BMR</span><b>{fmt(targets.bmr)} kcal</b></div><div className="target-row"><span>Estimated TDEE</span><b>{fmt(targets.tdee)} kcal</b></div><div className="target-row"><span>Goal adjustment</span><b>{profile.goal==='maintain'?'0':`${profile.goal==='lose'?'−':'+'}${fmt(profile.pace*7700/7)} kcal`}</b></div></div><div className="card macro-target-card"><h3>Suggested macro targets</h3><p>Starting estimates to support your goal.</p>{[['Protein',targets.protein,'blue'],['Carbohydrates',targets.carbs,'yellow'],['Fat',targets.fat,'purple']].map(([n,v,c])=><div className="target-row" key={n}><span><i className={`dot ${c}`}/>{n}</span><b>{v} g</b></div>)}</div><div className="safety-note"><ShieldCheck size={17}/><p>These are estimates, not medical advice. Actual needs vary. Avoid aggressive weight changes and consult a qualified professional if you have medical or dietary concerns.</p></div></div></div></>}

        {page==='Billing'&&<><div className="page-intro"><h2>Choose your NutriTrack plan</h2><p>Start with a card-authorized three-day trial. Your selected plan begins billing after the trial.</p></div>
          <div className="card settings-card billing-status"><div className="settings-title"><div className="settings-icon"><Wallet size={19}/></div><div><h3>Current access</h3><p>{access?.status === 'trialing' ? 'Your three-day trial is active.' : access?.status === 'active' ? 'Your subscription is active.' : 'You are currently using demo access.'}</p></div><span className="quality-pill good">{access?.status || 'Loading'}</span></div>
          {access?.trialEndsAt&&access.status==='trialing'&&<p className="field-help">Trial ends: {new Date(access.trialEndsAt).toLocaleString('en-IN')}</p>}
          {access?.paidUntil&&<p className="field-help">Access through: {new Date(access.paidUntil).toLocaleDateString('en-IN')}</p>}
          <button className="secondary-btn" onClick={refreshAccountAccess}>Refresh access</button>
          {billingMessage&&<div className="field-help">{billingMessage}</div>}{billingError&&<div className="error-box">{billingError}</div>}
          </div>
          <div className="grid-two billing-plans">
            <div className="card settings-card"><div className="setup-step">MONTHLY</div><h2>₹75 <small>/ month</small></h2><p>Flexible monthly billing after your trial.</p><ul><li>Three-day trial</li><li>20 AI analyses per day</li><li>500 AI analyses per month</li></ul><button className="primary-btn full-btn" disabled={!billingConsent||checkoutBusy||access?.status==='trialing'||access?.status==='active'} onClick={()=>startSubscription('monthly')}>{checkoutBusy?'Opening checkout…':'Start monthly trial'}</button></div>
            <div className="card settings-card"><div className="setup-step">ANNUAL</div><h2>₹500 <small>/ year</small></h2><p>One annual payment after your trial.</p><ul><li>Three-day trial</li><li>20 AI analyses per day</li><li>500 AI analyses per month</li></ul><button className="primary-btn full-btn" disabled={!billingConsent||checkoutBusy||access?.status==='trialing'||access?.status==='active'} onClick={()=>startSubscription('annual')}>{checkoutBusy?'Opening checkout…':'Start annual trial'}</button></div>
          </div>
          <div className="card settings-card"><label className="consent-row"><input type="checkbox" checked={billingConsent} onChange={e=>setBillingConsent(e.target.checked)}/><span>I authorize recurring payments for the plan I select. After the three-day trial, ₹75 will be charged monthly or ₹500 annually, depending on my selection, until I cancel. I understand Razorpay may perform a nominal payment-method authorization.</span></label><div className="field-help">The first charge date is three days after successful authorization. Razorpay Checkout displays the subscription authorization details. A trial is activated only after the server verifies the provider notification.</div></div>
        </>}
        {page==='Settings'&&<><div className="page-intro"><h2>Settings & integrations</h2><p>Configure your AI provider and manage your personal data.</p></div><div className="settings-layout">
          <div className="card settings-card">
            <div className="settings-title"><div className="settings-icon"><ShieldCheck size={19}/></div><div><h3>Account & cloud sync</h3><p>Sign in to keep your nutrition history across devices.</p></div><span className={authUser ? 'connected-dot' : ''}/></div>
            {!firebaseConfigured && <div className="field-help">Google sign-in is not configured yet. Follow <b>docs/FIREBASE_SETUP.md</b>, add the Firebase environment variables and redeploy.</div>}
            {authUser ? <>
              <div className="account-summary"><div className="avatar">{(authUser.displayName || authUser.email || 'N').slice(0,1).toUpperCase()}</div><div><b>{authUser.displayName || 'NutriTrack user'}</b><small>{authUser.email}</small></div><span className="quality-pill good">Signed in</span></div>
              <div className="field-help">{syncStatus === 'error' ? 'Cloud sync needs attention. Your local data is still available.' : 'Your profile, meals and weight history are backed up to your account and stay up to date across your devices.'}</div>
              <button className="secondary-btn" onClick={handleSignOut}><LogOut size={15}/> Sign out</button>
            </> : <button className="primary-btn" onClick={handleGoogleSignIn} disabled={authLoading || !firebaseConfigured}>{authLoading ? <LoaderCircle className="spin" size={16}/> : <ShieldCheck size={16}/>} Continue with Google</button>}
            {authError && <div className="error-box">{authError}</div>}
            <div className="field-help">Your account is the source of truth for your nutrition data.</div>
          </div>
          <div className="card settings-card"><div className="settings-title"><div className="settings-icon gemini"><Sparkles size={19}/></div><div><h3>NutriTrack AI</h3><p>Managed Gemini service for meal analysis.</p></div><span className="connected-dot"/></div><div className="field-help">AI requests are securely sent through NutriTrack's server. Your API key is never stored in this browser.</div><label className="field-label">GEMINI MODEL</label><select value={model} onChange={e=>{setModel(e.target.value);}}><option value="gemini-3.5-flash-lite">Gemini 3.5 Flash-Lite · lower cost</option><option value="gemini-3.8-flash">Gemini 3.8 Flash</option></select><div className="settings-actions"><button className="secondary-btn" onClick={testConnection} disabled={busy||!authUser}>{busy?<LoaderCircle className="spin" size={15}/>:<Zap size={15}/>} Test AI service</button></div>{!authUser&&<div className="field-help">Sign in with Google in the Account & cloud sync section to use AI.</div>}{error&&<div className="error-box">{error}</div>}</div>
          <div className="card settings-card"><div className="settings-title"><div className="settings-icon"><Wallet size={19}/></div><div><h3>Data & backups</h3><p>Your meals and profile are stored in your cloud account.</p></div></div><div className="storage-info"><div><b>{meals.length}</b><small>Meals stored</small></div><div><b>{weights.length}</b><small>Weight entries</small></div><div><b>{authUser ? (syncStatus === 'error' ? 'Issue' : 'Cloud') : 'Local'}</b><small>Storage mode</small></div></div><button className="backup-action" onClick={exportData}><CloudDownload size={17}/><div><b>Export backup</b><small>Download profile, meals and weight history as JSON</small></div><ChevronRight size={16}/></button><label className="backup-action import-label"><CloudDownload size={17}/><div><b>Import backup</b><small>Restore from a NutriTrack JSON backup</small></div><ChevronRight size={16}/><input type="file" accept="application/json,.json" onChange={importData}/></label><div className="field-help">Import replaces your account profile and history. Export backups regularly.</div></div>
          <div className="card settings-card"><div className="settings-title"><div className="settings-icon"><ShieldCheck size={19}/></div><div><h3>Privacy & security</h3><p>Understand where your information goes.</p></div></div><div className="privacy-list"><p><Check size={15}/> Meal history and goals are stored in your authenticated cloud account.</p><p><Check size={15}/> Meal descriptions and selected photos are sent to Gemini only when you request analysis; original photos are not retained.</p><p><Check size={15}/> Product photos are sent to Gemini with Google Search grounding. AI-interpreted details may be incomplete or incorrect; verify the product and nutrition label.</p><p><Check size={15}/> Nutrition values are marked as AI estimates, sourced catalogue values or unavailable; missing values are never assumed to be zero.</p><p><Check size={15}/> An account is required to access NutriTrack AI.</p><p><Check size={15}/> Gemini credentials are kept on the server and are not exposed in the browser.</p></div><button className="secondary-btn" onClick={handleRevokeSessions} disabled={sessionRevokeBusy||accountDeleteBusy}>{sessionRevokeBusy?<LoaderCircle className="spin" size={15}/>:<LogOut size={15}/>} {sessionRevokeBusy?'Signing out everywhere…':'Sign out on all devices'}</button>{sessionRevokeError&&<div className="error-box">{sessionRevokeError}</div>}<button className="danger-btn" onClick={handleDeleteAccount} disabled={accountDeleteBusy}>{accountDeleteBusy?<LoaderCircle className="spin" size={15}/>:<Trash2 size={15}/>} {accountDeleteBusy?'Deleting account…':'Delete account permanently'}</button>{accountDeleteError&&<div className="error-box">{accountDeleteError}</div>}<div className="field-help">Permanently deletes your sign-in, cloud data and usage records. Any Razorpay subscription is cancelled immediately before deletion.</div></div></div></>}
      </div>
      <footer className="footer"><span>© {new Date().getFullYear()} NutriTrack AI</span><span>Made for mindful everyday nutrition <HeartPulse size={13}/></span></footer>
    </main>
    {showSetup&&<div className="modal-backdrop"><div className="setup-modal"><div className="setup-brand"><div className="brand-mark"><Apple size={22}/></div><span>NutriTrack <b>AI</b></span></div><div className="setup-step">WELCOME · QUICK SETUP</div><h2>Your nutrition journey starts here.</h2><p>Set your country and profile details so food names and nutrition references use the right context. You can log by text or add a photo, then choose Food photo or Product barcode. AI-researched product details should be checked against the package.</p><div className="setup-fields"><NumberField label="Age" value={profile.age} suffix="years" onChange={v=>setProfile(p=>({...p,age:+v}))}/><NumberField label="Height" value={profile.height} suffix="cm" onChange={v=>setProfile(p=>({...p,height:+v}))}/><NumberField label="Current weight" value={profile.weight} suffix="kg" onChange={v=>setProfile(p=>({...p,weight:+v}))}/><NumberField label="Target weight" value={profile.targetWeight} suffix="kg" onChange={v=>setProfile(p=>({...p,targetWeight:+v}))}/><label className="number-field"><span>Sex for calorie & reference estimates</span><select value={profile.sex||'male'} onChange={e=>setProfile(p=>({...p,sex:e.target.value}))}><option value="male">Male</option><option value="female">Female</option></select></label></div><CountryField value={profile.countryCode||DEFAULT_COUNTRY_CODE} onChange={countryCode=>setProfile(p=>({...p,countryCode}))}/><label className="field-label">YOUR PRIMARY GOAL</label><div className="goal-options setup-goals">{[['lose','Lose weight',ArrowDownRight],['maintain','Maintain',Scale],['gain','Gain weight',ArrowUpRight]].map(([v,l,I])=><button key={v} className={profile.goal===v?'chosen':''} onClick={()=>setProfile(p=>({...p,goal:v}))}><I size={17}/><b>{l}</b></button>)}</div><button className="primary-btn full-btn" onClick={()=>{setShowSetup(false);setPage('Settings');}}>Continue to AI setup <ChevronRight size={16}/></button><button className="skip-btn" onClick={()=>{setShowSetup(false);}}>I'll configure this later</button><small className="setup-foot">You can change all of these details later in Goals and Settings.</small></div></div>}
    {notice&&<div className="toast"><Check size={16}/>{notice}</div>}
  </div>;
}
function MealRow({meal,onDelete,showDate=false,onSelect}){const Icon=meal.category==='Breakfast'?Coffee:meal.category==='Snack'?Apple:Utensils;return <div className="meal-row"><div className="meal-type-icon"><Icon size={18}/></div><button type="button" className="meal-info meal-open" onClick={()=>onSelect?.(meal.id)}><b>{meal.name}</b><small>{showDate?formatLongDate(meal.date)+' · ':''}{meal.category} · {meal.time}</small></button><div className="meal-macros"><b>{meal.calories==null?'—':fmt(meal.calories)+' kcal'}</b><small>{meal.protein==null?'—':fmt(meal.protein)+'g'} protein · {meal.carbs==null?'—':fmt(meal.carbs)+'g'} carbs</small></div><span className={`quality-pill ${meal.quality==='Good'?'good':''}`}>{meal.quality||'Logged'}</span><button className="icon-btn delete-btn" title="Delete meal" onClick={()=>onDelete(meal.id)}><Trash2 size={15}/></button></div>}
function EmptyState({icon:Icon,title,desc,action,onClick}){return <div className="empty-state"><div><Icon size={22}/></div><b>{title}</b><p>{desc}</p>{action&&<button className="secondary-btn" onClick={onClick}>{action}</button>}</div>}
function StatCard({icon:Icon,label,value,sub,color}){return <div className="card stat-card"><div className="card-head"><span>{label}</span><div className={`metric-icon ${color}`}><Icon size={17}/></div></div><strong>{value}</strong><small>{sub}</small></div>}
function CountryField({value,onChange,disabled=false}){return <label className="country-field"><span className="field-label">COUNTRY / FOOD MARKET</span><select value={value||DEFAULT_COUNTRY_CODE} onChange={e=>onChange(e.target.value)} disabled={disabled}><option value="">Choose your country</option>{COUNTRIES.map(country=><option key={country.code} value={country.code}>{country.name}</option>)}</select><small>Used to interpret local food names and product markets. You can change this later.</small></label>}
function NumberField({label,value,suffix,disabled=false,onChange}){return <label className="number-field"><span>{label}</span><div><input type="number" value={value} disabled={disabled} onChange={e=>onChange(e.target.value)}/><small>{suffix}</small></div></label>}

createRoot(document.getElementById('root')).render(<App/>);
