# Robot IK Lab — Tekillik Yakınında Nümerik Kararlılık

Tekillik yakınında ters kinematik çözücüleri için etkileşimli simülasyon, Mars görevi, rover yarışı, rover atölyesi ve gömülü donanım (float32/float16) anlatımı.
Kurulum ve internet bağlantısı gerektirmez.

## Nasıl açılır?

`index.html` dosyasına çift tıklayın. Chrome, Edge, Safari ve Firefox'ta çalışır.

## Bölümler

| Sekme | Ne işe yarar? |
|---|---|
| **Laboratuvar** | Pseudoinverse ve sağ kolda seçilen yöntem (DLS, Uyarlanır ya da LM) aynı problemde yan yana çalışır. Her iterasyon oynatılabilir, geri sarılabilir. Hedefi sürükleyerek değiştirebilirsiniz. **Matematik Mikroskobu**, seçili iterasyondaki e, J, σ, kazançlar, ham/uygulanan adım hesaplarını gerçek sayılarla gösterir. |
| **Mars Görevi** | Aynı kol ve aynı çözücülerle örnek toplama oyunu. Her denemeden sonra 40 yöntem/parametre birleşimi gerçekten çözülür, seçimin sıralanır. "Laboratuvarda incele" düğmesi denemeyi birebir laboratuvara taşır. |
| **Rover Atölyesi** | Kendi rover'ını kur: işlemci kartı (Arduino Uno, ESP32, STM32F4, Cortex-M55, STM32H7, Teensy 4.1, RAD750), eklem encoder'ı, kol ve IK yazılımı. Parçalar sürüklenip montaj alanına bırakılır. Rover üç testten geçer: **tekillik tüneli**, **60 görev** (projedeki problemler) ve **gerçek zaman**. Sonunda karne, "ustanın yorumu", görev rozetleri ve garaj vardır. |
| **Sayılar ve Donanım** | Sıfırdan anlatım: tıklanabilir float32/float16 bitleri, sayı cetveli, 1 + x = 1 deneyi (makine epsilonu), yıkıcı sadeleşme (det = ac − b²), hoparlör benzetmesiyle koşul sayısı ve encoder diski. |
| **Nasıl Çalışır?** | Kinematik, Jacobian, SVD, pseudoinverse, DLS, max_step ve maliyet konularının sade anlatımı. |

Klavye kısayolları:
- **Laboratuvar:** Boşluk oynatır veya durdurur, ← / → bir iterasyon geri veya ileri gider, Home başa sarar.
- **Oyun:** A / D veya ← / → ile sürülür, Enter kolu uzatır.

## Nümerik doğruluk

`js/ik.js`, Colab defterindeki Python fonksiyonlarının (`forward_kinematics_3r`, `jacobian_3r`,
`pseudoinverse_ik_3r`, `dls_ik_3r`) birebir aktarımıdır. Doğrulama iki adımda yapılır:

```bash
python3 tests/make_reference.py   # Python fonksiyonlarını notebook dökümünden çalıştırıp referans üretir
node tests/ik.test.js             # JS sonuçlarını referansla karşılaştırır
```

Son çalıştırmada **1026 / 1026 PASS** sonucu alındı. Kapsam:
- 3 temel senaryo,
- 28 λ taraması,
- seed 2026 ile 60 rastgele problem × 6 yöntem × 2 adım sınırı (0.2 ve ∞),
- tek adım λ tablosu, SVD ve birim testler,
- **uyarlanır sönümleme:** Colab'daki `adaptive_dls_ik_3r` fonksiyonunun 252 referans koşusu (`tests/adaptive_reference.json`; 3 senaryo + 60 problem × {sv, lm} × {0.2, ∞}) ve λ_k > 0 olan her adımda ‖Δθ_ham‖ ≤ ‖e‖/(2λ_k) teorik sınırı.

Tek bir koşu (erişilemez hedef, sv, max_step = ∞) **kaotiktir**. Kol 150 iterasyon boyunca neredeyse sönümsüz salınır, hata 0.8 ile 4.2 arasında gidip gelir. numpy SVD ile JS'teki kapalı form SVD arasındaki 10⁻¹² mertebesindeki yuvarlama farkı 13. iterasyondan sonra üstel büyür. Bu koşuda ilk 10 iterasyonun birebir aynı olması ve sonucun (başarısız, max_iter) aynı olması kontrol edilir.

İterasyon sayısı, başarı, son hata ve en büyük ham adım Python ile aynı çıkmaktadır.

## Uyarlanır sönümleme (üçüncü yöntem)

`IK.solve('sv' | 'lm', …)`, Colab'daki `adaptive_dls_ik_3r` fonksiyonunun birebir karşılığıdır. Adım DLS formülüyle hesaplanır, yalnızca λ_k her iterasyonda değişir:

- **sv (Uyarlanır):** λ_k² = 0, eğer σ_min ≥ ε; aksi hâlde λ_max²·(1 − (σ_min/ε)²). λ_k = 0 iken pseudoinverse adımı atılır. Varsayılanlar ε = 0.1, λ_max = 0.5.
- **lm (Levenberg–Marquardt):** λ_k² = ½‖e_k‖² + b. Varsayılan b = 10⁻³.

Simülasyondaki karşılıkları:

- **Laboratuvar:** "Yöntem parametreleri" altında sağ kolun yöntemi seçilir (DLS / Uyarlanır / LM). ε, λ_max ve b kaydırıcıyla değiştirilebilir.
  - Kartta o iterasyonun λ_k değeri görünür.
  - Tekillik grafiğinde λ_k noktaları ve ε eşiği çizilir.
  - Mikroskop, λ_k'nın nasıl hesaplandığını gerçek sayılarla gösterir.
  - Monte Carlo ve CSV dışa aktarma seçili yöntemle çalışır; CSV'de lambda_k sütunu vardır.
- **Mars Görevi:** Çözücü seçeneklerine Uyarlanır ve LM eklendi. Her denemede 40 seçenek çözülür.
- **Rover Yarışı:** Çözücü seçeneklerine Uyarlanır ve LM eklendi. Optimal arama 320 strateji dener.
- **Nasıl Çalışır?:** "Yöntem 3" kartı eklendi.

## Oyun kuralları (özet)

- **Deneme puanı** = örnek değeri − iterasyon × 1 − toplam eklem hareketi (rad) × 4 − motor şoku (30) − başarısızlık (25).
- **Motor şoku:** ham komut ‖Δθ_ham‖ > 10 rad. Kırılgan buz kristalleri bu durumda kırılır.
- **Akıllı seçim bonusu:** Seçim en iyi seçenekle eşitse +40 × seri, yakınsa +10 puan kazanılır.
- **Batarya:** eklem hareketi %0.6/rad, iterasyon %0.04, sürüş %0.8/birim tüketir. Görev sonunda kalan batarya × 2 bonus olarak eklenir.

Oyun kuralları (şok eşiği, maliyet katsayıları) eğitsel soyutlamalardır. Fiziksel tork veya enerji modeli değildir.
Kol–zemin çarpışması modellenmez (proje kapsamı dışında).

### Mantıksal açıklama, zor mod ve rover donanımı

- **🧠 Mantıksal açıkla:** Her denemenin sonuç kartında yer alır. Açılan pencere altı bölümden oluşur:
  1. durum teşhisi (σ, κ, erişim),
  2. kazananın puan hesabı,
  3. matematiksel gerekçe: 1/σ ile σ/(σ²+λ²) kazançlarının karşılaştırması ve ρ = λ²/(σ²+λ²) yakınsama oranı,
  4. max_step karşılaştırması,
  5. senin seçiminle farkın kalem kalem dökümü,
  6. akılda kalacak kural.

  Tüm sayılar 40 seçeneğin gerçek çözümlerinden gelir.
- **Zor mod:**
  - Batarya %75'ten başlar.
  - **Meteorit parçaları** (300 puan) tol = 10⁻⁶ ister.
  - Üçüncü örnekten sonra **3. eklem kilitlenir**. Çözücüde bu eklemin Jacobian sütunu sıfırlanır (`IK.solve(..., { locked: [2] })`). Kol 2R gibi davranır: det J = L₁·Lₑ·sin(θ₂+β).
- **Rover donanımı:**
  - 🧪 **Dijital ikiz** (−%3 batarya, kısayol T): seçili ayarlarla kolu sanal olarak çalıştırır; hayalet yörünge, tahmini iterasyon, enerji ve şok riskini gösterir. Ayar değişince önizleme geçersiz olur.
  - 🦾 **Uzatma modülü** (150 puan): L₃ = 1.1 olur, erişim 2.9'a çıkar ve tuzak kristale ulaşılabilir.
  - 🔧 **Tamir** (−%12 batarya): kilitli eklemi açar.

`locked` seçeneği varsayılan olarak kapalıdır; Python ile karşılaştırma testleri bundan etkilenmez.

## Rover Yarışı

İki otonom rover aynı haritada, kendi seçilen algoritmalarıyla tüm örnekleri toplar. Ekran üst ve alt olarak ikiye bölünür, iki rover aynı anda başlar.

- **Her rover için seçilenler:**
  - çözücü (Pseudoinverse / DLS / Uyarlanır / LM)
  - λ
  - max_step
  - park stratejisi (rahat yaklaş / sınırda dur)
  - kol katlama
  - sürüş (Eko / Turbo)
- **Hazır ayarlar:** Hızlı ve agresif · Dengeli · Temkinli.
- **Maliyet** = süre (s) + enerji + kaçırılan örnek × 20. Kazanan en düşük maliyetle bitirendir.
  - Her IK iterasyonu 0.06 s + ‖Δθ‖/2.5 s sürer.
  - Eklem enerjisi Σ‖Δθ‖'dır. Kolu büyük adımlarla döndüren rover hızlıdır, ama fazla dönüş hem enerji hem hareket süresi olarak geri ödenir.
  - Motor şoku (ham komut > 10 rad) 1.5 s kalibrasyon ekler.
  - Erişilemez zirveyi atlamak cezasızdır.
- **Sonuç ekranında görünenler:**
  - kazanan ve fark,
  - 8 metrik kartı,
  - maliyet-zaman grafiği,
  - kalem kalem maliyet dökümü,
  - "Neden kazandı?" açıklaması,
  - örnek örnek karşılaştırma tablosu.

## Gömülü donanım hassasiyeti (Aşama 5F)

`js/hw.js`, Colab defterindeki **Aşama 5F**'nin JavaScript karşılığıdır.

**Yöntem.** IEEE 754'e göre +, −, ×, ÷ ve √ sonucu, hedef formatta en yakın sayıya yuvarlanır. Her işlemden sonra sonucu yuvarlamak, o işlemcinin vereceği sonucu taklit eder:
- float32 için `Math.fround` kullanılır.
- float16 için kendi `f16` fonksiyonumuz kullanılır.

Fiziksel donanımda ölçüm yapılmamıştır.

**Karşılaştırılan yöntemler:**
- **PINV (gömülü):** Jᵀ(JJᵀ)⁻¹e, 2×2 kapalı formülle.
- **PINV (SVD):** tekil değer ayrışımıyla.
- **DLS:** aynı kapalı formül, λ² eklenmiş hâliyle.

Açı ölçümünde encoder çözünürlüğü de modellenir. Kontrolcü yalnızca en yakın çentiği görür. Bu yüzden "sensöre göre vardı, gerçekte değil" durumu ayrıca raporlanır.

**Kullanıldığı sekmeler:**
- **Laboratuvar:** "Donanım · işlemci ve sensör" paneli ve **N · NaN avı** senaryosu. Varsayılan ayarda (Bilgisayar · float64 · SVD · ideal sensör) eski `IK.solve` yolu kullanılır; Python karşılaştırması aynı kalır.
- **Mars Görevi:** Rover ucuz **STM32F4 (float32)** kartla başlar. NaN üretilirse kontrolcü çöker (−40 puan). 80 puana STM32H7 (float64) kartına yükseltilebilir.
- **Rover Yarışı:** Her rover için kontrol kartı seçilir. NaN üretilirse kontrolcü 2 s yeniden başlar ve o örnek kaçar.
- **Rover Atölyesi** ve **Sayılar ve Donanım** sekmeleri.

**Süre modeli eğitseldir.** Belgelenmiş tek sayı şudur: Cortex-M4F'de float32 bölme ve karekök yaklaşık 14 çevrim sürer. Kartlardaki fiyatlar temsilidir.

**Doğrulama:**

```bash
node tests/hw.test.js     # 64 test: float16 = numpy (533 sayı), float64'te HW = IK, 5F.1/5F.3 örüntüleri, işlem sayısı (95)
```
