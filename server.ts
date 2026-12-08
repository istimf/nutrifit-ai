import express from 'express';
import http from 'http';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

app.use(express.json({ limit: '35mb' }));

// Initialiser le client GoogleGenAI côté serveur avec headers requis
function getAiClient() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('La clé GEMINI_API_KEY est manquante sur le serveur.');
  }
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Endpoint d'analyse d'image et de repas
app.post('/api/analyze-meal', async (req, res) => {
  try {
    const { imageBase64, mimeType = 'image/jpeg', mealDescription, mealType = 'lunch' } = req.body;

    if (!imageBase64 && !mealDescription) {
      return res.status(400).json({ error: 'Une image ou une description du repas est requise.' });
    }

    const promptText = `Tu es un nutritionniste et diététicien expert en reconnaissance visuelle d'aliments et calcul calorique de précision.
Analyse ce repas ${mealDescription ? `(indices fournis par l'utilisateur: "${mealDescription}")` : ''} pour le moment : ${mealType}.

Identifie précisément :
1. Le nom complet et appétissant du plat en français.
2. La liste détaillée des ingrédients et éléments détectés avec leur poids estimé en grammes et leurs calories.
3. Le total des calories (kcal) avec une estimation réaliste de la portion.
4. Les macronutriments complets : protéines (g), glucides (g), lipides (g), fibres alimentaires (g), sel/sodium (g estimé).
5. Un Nutri-Score estimé (A, B, C, D ou E).
6. Un score santé global sur 10.
7. Une analyse nutritionnelle détaillée en 2-3 phrases (points forts, équilibre, oméga/vitamines, impact glycémique).
8. Des conseils pour optimiser ce plat pour maintenir son poids idéal (ex: réduction de sauces, ajout de fibres, timing).
9. Des équivalents d'efforts physiques types pour compenser ou brûler ce repas (ex: minutes de marche rapide, minutes de course, minutes de vélo).`;

    const parts: any[] = [];
    if (imageBase64) {
      // Nettoyer le préfixe data URL si présent
      const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      parts.push({
        inlineData: {
          mimeType: mimeType,
          data: cleanBase64,
        },
      });
    }

    parts.push({
      text: promptText,
    });

    const ai = getAiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        systemInstruction: "Tu es un chef nutritionniste bilingue français hautement qualifié. Réponds toujours avec exactitude en JSON valide strictement structuré selon le schéma fourni. Tout le texte descriptif doit être en français naturel.",
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            dishName: { type: Type.STRING, description: 'Nom appétissant et précis du plat' },
            category: { type: Type.STRING, description: 'Catégorie du repas (Petit-déjeuner, Déjeuner, Dîner, Collation)' },
            portionDescription: { type: Type.STRING, description: 'Description de la portion (ex: 1 assiette complète 420g)' },
            totalCalories: { type: Type.NUMBER, description: 'Total des calories en kcal' },
            macros: {
              type: Type.OBJECT,
              properties: {
                protein: { type: Type.NUMBER, description: 'Protéines en grammes' },
                carbs: { type: Type.NUMBER, description: 'Glucides en grammes' },
                fat: { type: Type.NUMBER, description: 'Lipides en grammes' },
                fiber: { type: Type.NUMBER, description: 'Fibres alimentaires en grammes' },
                sugar: { type: Type.NUMBER, description: 'Sucres en grammes' },
              },
              required: ['protein', 'carbs', 'fat', 'fiber'],
            },
            nutriScore: { type: Type.STRING, description: 'Note Nutri-Score (A, B, C, D ou E)' },
            healthScore: { type: Type.NUMBER, description: 'Note santé de 1 à 10' },
            ingredients: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING, description: "Nom de l'ingrédient" },
                  estimatedWeightGrams: { type: Type.NUMBER, description: 'Poids estimé en grammes' },
                  calories: { type: Type.NUMBER, description: 'Calories apportées' },
                  portionLabel: { type: Type.STRING, description: 'ex: 1 filet moyen, 1 tasse, 2 cuillères' },
                },
                required: ['name', 'estimatedWeightGrams', 'calories'],
              },
            },
            nutritionalAnalysis: { type: Type.STRING, description: 'Analyse diététique et équilibre des macronutriments' },
            dietitianTips: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Conseils pratiques pour optimiser ce repas'
            },
            effortEquivalents: {
              type: Type.OBJECT,
              properties: {
                briskWalkMinutes: { type: Type.NUMBER, description: 'Minutes de marche active (5.5 km/h)' },
                runningMinutes: { type: Type.NUMBER, description: 'Minutes de course à pied (9 km/h)' },
                cyclingMinutes: { type: Type.NUMBER, description: 'Minutes de vélo allure modérée' },
                swimmingMinutes: { type: Type.NUMBER, description: 'Minutes de natation' },
                hiitMinutes: { type: Type.NUMBER, description: 'Minutes de cardio intense / HIIT' },
              },
              required: ['briskWalkMinutes', 'runningMinutes', 'cyclingMinutes'],
            },
          },
          required: ['dishName', 'totalCalories', 'macros', 'nutriScore', 'healthScore', 'ingredients', 'nutritionalAnalysis', 'dietitianTips', 'effortEquivalents'],
        },
      },
    });

    const responseText = response.text || '{}';
    const parsedData = JSON.parse(responseText);
    return res.json({ success: true, data: parsedData });
  } catch (error: any) {
    console.error('Error analyzing meal:', error);
    return res.status(500).json({ error: error.message || "Erreur lors de l'analyse du repas" });
  }
});

// Endpoint de coaching d'effort physique personnalisé basé sur Google Fit et le poids idéal
app.post('/api/coach-recommendation', async (req, res) => {
  try {
    const {
      currentCaloriesConsumed,
      caloriesBurnedTotal,
      activeCaloriesBurned,
      stepCount,
      currentWeight,
      targetWeight,
      bmr,
      tdeeTarget,
      mealsCount,
      remainingCaloriesBudget,
    } = req.body;

    const prompt = `Tu es un coach sportif et nutritionniste expert en gestion et stabilisation du poids idéal.
Données de l'utilisateur aujourd'hui :
- Poids actuel : ${currentWeight} kg
- Poids idéal visé : ${targetWeight} kg
- Métabolisme de base (BMR) : ${bmr} kcal
- Budget énergétique cible de maintien (TDEE) : ${tdeeTarget} kcal
- Calories consommées aujourd'hui (${mealsCount} repas enregistrés) : ${currentCaloriesConsumed} kcal
- Activité physique Google Fit enregistrée aujourd'hui :
  * Calories actives brûlées : ${activeCaloriesBurned} kcal
  * Pas effectués : ${stepCount} pas
  * Total calories dépensées estimées : ${caloriesBurnedTotal} kcal
- Solde calorique restant pour maintien idéal : ${remainingCaloriesBudget} kcal

Rédige un plan d'action d'effort pour la journée afin de maintenir exactement le poids idéal :
1. Un diagnostic ultra clair de la balance énergétique du jour (Déficit, Équilibre parfait ou Léger surplus).
2. La recommandation d'effort précise (ex: ajouter 3500 pas, faire 25 min de vélo d'appartement ou une marche digestive de 30 min, ou bien repos mérité si l'objectif est déjà atteint).
3. Trois options d'exercices adaptées avec durée précise en minutes et calories brûlées.
4. Un conseil d'hydratation et de timing (avant ou après le prochain repas).
5. Un message d'encouragement dynamique et bienveillant en français.`;

    const ai = getAiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            status: { type: Type.STRING, description: "Statut: 'on_track' | 'needs_effort' | 'surplus_alert' | 'deficit_recovery'" },
            headline: { type: Type.STRING, description: "Titre percutant du diagnostic (ex: 'Objectif presque atteint !')" },
            summary: { type: Type.STRING, description: "Explication claire de la situation énergétique" },
            recommendedEffortKcal: { type: Type.NUMBER, description: "Nombre de calories supplémentaires à dépenser aujourd'hui" },
            recommendedStepsToAdd: { type: Type.NUMBER, description: "Nombre de pas recommandés à rajouter aujourd'hui" },
            exerciseOptions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  activityName: { type: Type.STRING, description: "Nom de l'activité (ex: Marche active après dîner)" },
                  durationMinutes: { type: Type.NUMBER, description: "Durée en minutes" },
                  intensity: { type: Type.STRING, description: "Douce, Modérée, ou Intense" },
                  expectedBurnKcal: { type: Type.NUMBER, description: "Calories dépensées" },
                  iconType: { type: Type.STRING, description: "walk, run, bike, swim, workout" },
                  tips: { type: Type.STRING, description: "Astuce d'exécution" }
                },
                required: ['activityName', 'durationMinutes', 'intensity', 'expectedBurnKcal', 'iconType']
              }
            },
            hydrationAndRecoveryTip: { type: Type.STRING, description: "Conseil d'hydratation ou de récupération" },
            motivationQuote: { type: Type.STRING, description: "Phrase de motivation stimulante" }
          },
          required: ['status', 'headline', 'summary', 'recommendedEffortKcal', 'exerciseOptions', 'hydrationAndRecoveryTip', 'motivationQuote']
        }
      }
    });

    const parsed = JSON.parse(response.text || '{}');
    return res.json({ success: true, data: parsed });
  } catch (error: any) {
    console.error('Coach recommendation error:', error);
    return res.status(500).json({ error: error.message || "Erreur de génération du conseil" });
  }
});

// Endpoint de téléchargement de l'archive complète du projet (.tar.gz)
app.get('/api/download-archive', (req, res) => {
  try {
    const distDir = path.resolve(__dirname, 'dist');
    const archivePath = path.resolve(distDir, 'nutrifit-ai.tar.gz');
    execFileSync('mkdir', ['-p', distDir]);
    execFileSync('tar', ['--exclude=./node_modules', '--exclude=./dist', '--exclude=./.git', '-czf', archivePath, '.'], {
      cwd: __dirname,
    });
    res.download(archivePath, 'nutrifit-ai.tar.gz');
  } catch (e: any) {
    console.error('Archive generation error:', e);
    res.status(500).json({ error: 'Impossible de générer l\'archive.' });
  }
});

// Endpoint pour pousser le code vers le dépôt GitHub de l'utilisateur
app.post('/api/git-push', (req, res) => {
  const { repoUrl, personalAccessToken } = req.body;
  if (!repoUrl || typeof repoUrl !== 'string') {
    return res.status(400).json({ error: "L'URL de votre dépôt GitHub est requise (ex: https://github.com/votre_pseudo/nutrifit-ai)." });
  }

  const trimmedToken = typeof personalAccessToken === 'string' ? personalAccessToken.trim() : '';
  if (!trimmedToken) {
    return res.status(400).json({ error: 'Un GitHub Personal Access Token (PAT) est requis pour envoyer le code.' });
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(repoUrl.trim());
    if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'github.com') {
      return res.status(400).json({ error: 'Veuillez fournir une URL HTTPS valide sur github.com.' });
    }
  } catch {
    return res.status(400).json({ error: 'URL de dépôt GitHub invalide.' });
  }

  const cleanUrl = parsedUrl.href.replace(/\/+$/, '').endsWith('.git')
    ? parsedUrl.href.replace(/\/+$/, '')
    : `${parsedUrl.href.replace(/\/+$/, '')}.git`;
  const authUrl = cleanUrl.replace('https://', `https://x-access-token:${encodeURIComponent(trimmedToken)}@`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nutrifit-git-'));
  const gitEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const runGit = (args: string[], timeout = 30000) =>
    execFileSync('git', ['-c', 'safe.directory=*', ...args], {
      cwd: tmpDir,
      env: gitEnv,
      encoding: 'utf-8',
      timeout,
    });

  const excludedNames = new Set(['node_modules', 'dist', 'dev-dist', '.git', 'build', 'coverage']);

  const copyProjectFiles = (srcDir: string, destDir: string, relBase = '') => {
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      const name = entry.name;
      const relPath = relBase ? `${relBase}/${name}` : name;

      if (excludedNames.has(name)) continue;
      if (relPath === 'public/assets/aistudio') continue;
      if (name.startsWith('.env') && name !== '.env.example') continue;

      const srcPath = path.join(srcDir, name);
      const destPath = path.join(destDir, name);
      if (entry.isDirectory()) {
        fs.mkdirSync(destPath, { recursive: true });
        copyProjectFiles(srcPath, destPath, relPath);
      } else if (entry.isFile()) {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  };

  try {
    copyProjectFiles(__dirname, tmpDir);

    runGit(['init']);
    runGit(['config', 'user.name', 'NutriFit AI']);
    runGit(['config', 'user.email', 'nutrifit@users.noreply.github.com']);
    runGit(['branch', '-M', 'main']);
    runGit(['add', '-A']);
    runGit(['commit', '-m', 'Mise à jour NutriFit AI']);
    runGit(['remote', 'add', 'origin', authUrl]);
    const output = runGit(['push', '-u', 'origin', 'main', '--force'], 45000);

    return res.json({
      success: true,
      message: 'Félicitations ! Votre code a été déployé avec succès sur votre dépôt GitHub.',
      output,
    });
  } catch (err: any) {
    const rawMsg = err.stderr?.toString() || err.message || 'Échec du git push vers GitHub.';
    const safeMsg = rawMsg.replaceAll(trimmedToken, '***').replaceAll(encodeURIComponent(trimmedToken), '***');
    console.error('Git push error:', safeMsg);
    return res.status(500).json({
      error: safeMsg,
    });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
});

// Configuration Vite middlewares en développement
async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://localhost');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + hash;
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Mode production
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 NutriFit AI Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
