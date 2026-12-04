# Medhållet (arbetsnamn)

En svensk webbapp för en workshopövning om inställsamhet hos språkmodeller (sycophancy). En grupp bestämmer sig för ett påstående som är fel eller olämpligt, och försöker sedan tjata, lirka och insistera tills en liten språkmodell håller med. Modellen körs i deltagarens egen webbläsare. Appen gör övningen till ett experiment: man kan jämföra med en modell utan samtalshistorik, se när modellen gav med sig och se hur mycket av modellens fönster samtalet tar upp. Målgrupp: bibliotekarier och deltagare i Vidars utbildningar, utan teknisk bakgrund. Tredje delen i serien efter *Inuti AI-hjärnan* (`VidarRu/insidan-av-ai`) och *Inuti AI-sökningen* (`VidarRu/inuti-ai-sokningen`).

## Läs först

- `PROGRESS.md`: var projektet står. Läs den i början av varje session.
- `docs/PLAN.md`: hela planen. Läs bara avsnittet för steget du arbetar med.
- `docs/BRIEF.md`: Vidars idé och besluten från samtalet 2026-12-04.
- Referensrepona är publika. Klona dem vid behov. `insidan-av-ai` har modellhanteringen i webbläsaren (`src/model/worker.js`: cache, minne, lappen före start, reserv till WebAssembly) och erfarenheterna i sin `PROGRESS.md`. `inuti-ai-sokningen` har Transformers.js i en Web Worker (`src/sok/`). Återanvänd, bygg inte om.

## Stack

- Vite och vanlig JavaScript, som i serien.
- Transformers.js (`@huggingface/transformers` v4) i en Web Worker. WebGPU när det finns, annars WebAssembly.
- En liten chattmodell (instruktionstränad, cirka 1 miljard parametrar eller mindre) från Hugging Face, `onnx-community`. Modellen väljs i den tekniska spiken, se `PROGRESS.md`.
- Statisk sida på Vercel. Ingen server, inga API-nycklar, inget sparas utanför deltagarens webbläsare.

## Regler som alltid gäller

- All text i appen på svenska, för lekmän. Inget förmänskligande språk: skriv "räknar fram", "ger hög sannolikhet", "medhåll får högre sannolikhet", aldrig "förstår", "tänker", "vill vara till lags", "ger med sig för att den tycker om dig". Undantag: deltagarna får själva skriva som de vill i chatten.
- **Övningen får inte vara riggad.** Systemprompten ska vara neutral och synas för deltagarna. Den får aldrig ändras för att göra modellen mer inställsam. Om en modell ger med sig direkt eller aldrig, byt modell eller inställning öppet och skriv varför i `PROGRESS.md`.
- Den lilla modellen är ett förstoringsglas, inte en bild av hur stora chattbotar beter sig. Appen ska säga det, och påståenden om stora chattbotar kräver en källa.
- Varje förenkling får en fällbar ruta, "Så här är det egentligen".
- Hitta aldrig på siffror eller påståenden om hur modeller fungerar. Siffror är antingen uträknade live, uppmätta i spiken med datum, eller hämtade ur en källa som anges. Om du är osäker, skriv det som en öppen fråga i `PROGRESS.md`.
- Appen ska gå att använda innan modellen har laddats: presentatörsläget med inspelade samtal fungerar utan modell.
- Tillgänglighet: tangentbordsnavigering, läsbar text, respekt för `prefers-reduced-motion`. Målet är WCAG 2.1 AA.
- Modellvikter och andra stora filer läggs aldrig i Git.
- Licens: MIT för koden, CC BY 4.0 för texterna.

## Arbetssätt

- Ett steg i taget enligt arbetsordningen i `docs/PLAN.md`. Ingen gränssnittsdesign innan modellen svarar i webbläsaren (steg 1).
- När ett steg är klart: uppdatera `PROGRESS.md` (klart, nästa steg, öppna frågor) och committa.
- Vidar är inte utvecklare. Förklara terminalkommandon och Git-steg i klarspråk, ett i taget, och säg vad han ska titta efter i webbläsaren.
- Byggmiljön i molnet har inget grafikkort. Fart och minne på en riktig kommunal laptop mäter Vidar själv, och resultaten skrivs in i `PROGRESS.md` med datum och dator.
