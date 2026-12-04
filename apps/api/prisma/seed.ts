import { PrismaClient, PricingType } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  console.log("🌱 Starting KaamConnect database seed...");

  // ==========================================
  // 1. SEED CITY HUBS
  // ==========================================
  console.log("📍 Seeding City Hubs...");
  const lucknowHub = await prisma.cityHub.upsert({
    where: { slug: "lucknow" },
    update: {
      nameEn: "Lucknow",
      nameHi: "लखनऊ",
      state: "Uttar Pradesh",
      isActive: true,
    },
    create: {
      slug: "lucknow",
      nameEn: "Lucknow",
      nameHi: "लखनऊ",
      state: "Uttar Pradesh",
      isActive: true,
    },
  });

  await prisma.cityHub.upsert({
    where: { slug: "kanpur" },
    update: { nameEn: "Kanpur", nameHi: "कानपुर", state: "Uttar Pradesh", isActive: false },
    create: { slug: "kanpur", nameEn: "Kanpur", nameHi: "कानपुर", state: "Uttar Pradesh", isActive: false },
  });

  await prisma.cityHub.upsert({
    where: { slug: "delhi-ncr" },
    update: { nameEn: "Delhi NCR", nameHi: "दिल्ली एनसीआर", state: "Delhi", isActive: false },
    create: { slug: "delhi-ncr", nameEn: "Delhi NCR", nameHi: "दिल्ली एनसीआर", state: "Delhi", isActive: false },
  });

  await prisma.cityHub.upsert({
    where: { slug: "varanasi" },
    update: { nameEn: "Varanasi", nameHi: "वाराणसी", state: "Uttar Pradesh", isActive: false },
    create: { slug: "varanasi", nameEn: "Varanasi", nameHi: "वाराणसी", state: "Uttar Pradesh", isActive: false },
  });

  await prisma.cityHub.upsert({
    where: { slug: "prayagraj" },
    update: { nameEn: "Prayagraj", nameHi: "प्रयागराज", state: "Uttar Pradesh", isActive: false },
    create: { slug: "prayagraj", nameEn: "Prayagraj", nameHi: "प्रयागराज", state: "Uttar Pradesh", isActive: false },
  });

  // ==========================================
  // 2. SEED LUCKNOW LOCALITIES (SERVICE AREAS)
  // ==========================================
  console.log("🏘️ Seeding Lucknow Localities (Service Areas)...");
  const lucknowLocalities = [
    { localityNameEn: "Gomti Nagar", localityNameHi: "गोमती नगर", pincode: "226010", lat: 26.8500, lng: 80.9900 },
    { localityNameEn: "Hazratganj", localityNameHi: "हज़रतगंज", pincode: "226001", lat: 26.8467, lng: 80.9460 },
    { localityNameEn: "Indira Nagar", localityNameHi: "इंदिरा नगर", pincode: "226016", lat: 26.8800, lng: 80.9800 },
    { localityNameEn: "Alambagh", localityNameHi: "आलमबाग", pincode: "226005", lat: 26.8100, lng: 80.9100 },
    { localityNameEn: "Mahanagar", localityNameHi: "महानगर", pincode: "226006", lat: 26.8700, lng: 80.9500 },
    { localityNameEn: "Ashiyana", localityNameHi: "आशियाना", pincode: "226012", lat: 26.7900, lng: 80.9200 },
    { localityNameEn: "Vikas Nagar", localityNameHi: "विकास नगर", pincode: "226022", lat: 26.8900, lng: 80.9600 },
    { localityNameEn: "Janki Puram", localityNameHi: "जानकीपुरम", pincode: "226021", lat: 26.9100, lng: 80.9400 },
  ];

  for (const loc of lucknowLocalities) {
    const existing = await prisma.serviceArea.findFirst({
      where: { cityHubId: lucknowHub.id, pincode: loc.pincode, localityNameEn: loc.localityNameEn },
    });

    if (existing) {
      await prisma.serviceArea.update({
        where: { id: existing.id },
        data: {
          localityNameHi: loc.localityNameHi,
          centerLatitude: loc.lat,
          centerLongitude: loc.lng,
          isActive: true,
        },
      });
    } else {
      await prisma.serviceArea.create({
        data: {
          cityHubId: lucknowHub.id,
          localityNameEn: loc.localityNameEn,
          localityNameHi: loc.localityNameHi,
          pincode: loc.pincode,
          centerLatitude: loc.lat,
          centerLongitude: loc.lng,
          isActive: true,
        },
      });
    }
  }

  // ==========================================
  // 3. SEED SERVICE CATEGORIES
  // ==========================================
  console.log("🛠️ Seeding Service Categories with Commission Policies...");
  const categoriesData = [
    {
      slug: "plumbing",
      nameEn: "Plumbing",
      nameHi: "प्लंबिंग (नल व पाइप)",
      iconName: "Wrench",
      descriptionEn: "Tap leakage, pipe fitting, flush tank repair, overhead tank cleaning & water motor servicing.",
      descriptionHi: "नल लीकेज, पाइप फिटिंग, फ्लश टैंक रिपेयर एवं मोटर इंस्टालेशन।",
      startingPrice: 199.00,
      pricingType: PricingType.FIXED,
      unit: "inspection / fix",
      imageUrl: "https://images.unsplash.com/photo-1585704032915-c3400ca199e7?auto=format&fit=crop&w=600&q=80",
      isPopular: true,
      activeCount: 42,
      commissionRatePercent: 10.00,
    },
    {
      slug: "electrician",
      nameEn: "Electrical",
      nameHi: "इलेक्ट्रिकल (बिजली कार्य)",
      iconName: "Zap",
      descriptionEn: "Fan installation, switchboard repair, MCB tripping, house rewiring & inverter battery connections.",
      descriptionHi: "पंखा फिटिंग, स्विच बोर्ड रिपेयर, एमसीबी और इन्वर्टर कनेक्शन।",
      startingPrice: 149.00,
      pricingType: PricingType.FIXED,
      unit: "per point",
      imageUrl: "https://images.unsplash.com/photo-1621905251189-08b45d6a269e?auto=format&fit=crop&w=600&q=80",
      isPopular: true,
      activeCount: 56,
      commissionRatePercent: 10.00,
    },
    {
      slug: "mason-mistri",
      nameEn: "Masonry / Mistri",
      nameHi: "राजमिस्त्री (चिनाई व प्लास्टर)",
      iconName: "HardHat",
      descriptionEn: "Brickwork, cement plastering, boundary wall, foundation repair, lintel casting & concrete work.",
      descriptionHi: "ईंट चिनाई, प्लास्टर, बाउंड्री वॉल और कंक्रीट निर्माण।",
      startingPrice: 850.00,
      pricingType: PricingType.DAILY_WAGE,
      unit: "per day (8 hrs)",
      imageUrl: "https://images.unsplash.com/photo-1504307651254-35680f356dfd?auto=format&fit=crop&w=600&q=80",
      isPopular: true,
      activeCount: 38,
      commissionRatePercent: 5.00,
    },
    {
      slug: "labour-beldar",
      nameEn: "Daily Wage Labour",
      nameHi: "दैनिक मजदूर / बेलदार",
      iconName: "Users",
      descriptionEn: "Construction helpers, debris loading, material shifting, pit digging & site manual work.",
      descriptionHi: "सामग्री ढुलाई, मलबा सफाई, खुदाई और सहायक कार्य।",
      startingPrice: 550.00,
      pricingType: PricingType.DAILY_WAGE,
      unit: "per day (8 hrs)",
      imageUrl: "https://images.unsplash.com/photo-1541888946425-d0fbb186156f?auto=format&fit=crop&w=600&q=80",
      isPopular: true,
      activeCount: 84,
      commissionRatePercent: 5.00,
    },
    {
      slug: "carpenter",
      nameEn: "Carpentry",
      nameHi: "बढ़ई / कारपेंटर",
      iconName: "Hammer",
      descriptionEn: "Door lock installation, hinge replacement, modular kitchen repair, wardrobe fixing & custom woodwork.",
      descriptionHi: "दरवाजा लॉक, कब्ज़ा बदलाव, किचन रिपेयर व अलमारी फिटिंग।",
      startingPrice: 249.00,
      pricingType: PricingType.FIXED,
      unit: "per task",
      imageUrl: "https://images.unsplash.com/photo-1533090161767-e6ffed986c88?auto=format&fit=crop&w=600&q=80",
      isPopular: true,
      activeCount: 29,
      commissionRatePercent: 10.00,
    },
    {
      slug: "painter",
      nameEn: "Painting",
      nameHi: "पेंटिंग व पुट्टी कार्य",
      iconName: "Paintbrush",
      descriptionEn: "Interior/exterior wall painting, waterproofing primer, Birla putty finishing, enamel painting & texture coats.",
      descriptionHi: "आंतरिक/बाहरी पेंटिंग, वॉटरप्रूफिंग, पुट्टी व टेक्सचर फिनिश।",
      startingPrice: 999.00,
      pricingType: PricingType.QUOTE,
      unit: "per room / sq ft",
      imageUrl: "https://images.unsplash.com/photo-1589939705384-5185137a7f0f?auto=format&fit=crop&w=600&q=80",
      isPopular: false,
      activeCount: 31,
      commissionRatePercent: 12.00,
    },
    {
      slug: "ac-service",
      nameEn: "AC Repair & Servicing",
      nameHi: "एसी रिपेयर व सर्विस",
      iconName: "AirVent",
      descriptionEn: "Split & window AC power jet servicing, gas charging (R32/R410), PCB repair, compressor diagnosis & installation.",
      descriptionHi: "स्प्लिट व विंडो एसी पावर जेट सर्विस, गैस चार्जिंग व पीसीबी रिपेयर।",
      startingPrice: 399.00,
      pricingType: PricingType.FIXED,
      unit: "per unit",
      imageUrl: "https://images.unsplash.com/photo-1621905252507-b35492cc74b4?auto=format&fit=crop&w=600&q=80",
      isPopular: true,
      activeCount: 45,
      commissionRatePercent: 10.00,
    },
    {
      slug: "cleaning",
      nameEn: "Deep Home Cleaning",
      nameHi: "डीप क्लीनिंग व सफाई",
      iconName: "Sparkles",
      descriptionEn: "Kitchen degreasing, bathroom descaling, sofa shampooing, floor scrubbing & full home move-in sanitization.",
      descriptionHi: "किचन, बाथरूम, सोफा शैम्पू एवं संपूर्ण घर डीप क्लीनिंग।",
      startingPrice: 499.00,
      pricingType: PricingType.FIXED,
      unit: "per service",
      imageUrl: "https://images.unsplash.com/photo-1581578731548-c64695cc6952?auto=format&fit=crop&w=600&q=80",
      isPopular: false,
      activeCount: 22,
      commissionRatePercent: 10.00,
    },
    {
      slug: "tile-work",
      nameEn: "Tile Work & Flooring",
      nameHi: "टाइल व फ्लोरिंग",
      iconName: "Grid",
      descriptionEn: "Bathroom wall tiles, vitrified floor tile laying, marble polishing, tile skirting & grout joint repair.",
      descriptionHi: "बाथरूम टाइल, फ्लोर टाइल फिटिंग, मार्बल पॉलिश व ग्राउटिंग।",
      startingPrice: 1200.00,
      pricingType: PricingType.QUOTE,
      unit: "quote based / sq ft",
      imageUrl: "https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=600&q=80",
      isPopular: false,
      activeCount: 19,
      commissionRatePercent: 10.00,
    },
    {
      slug: "pop-ceiling",
      nameEn: "POP and False Ceiling",
      nameHi: "पीओपी एवं फॉल्स सीलिंग",
      iconName: "Layers",
      descriptionEn: "Gypsum false ceiling, POP cornice mouldings, cove light ceiling design & repair of water-damaged POP.",
      descriptionHi: "जिप्सम फॉल्स सीलिंग, पीओपी मोल्डिंग व कोव लाइट डिजाइन।",
      startingPrice: 1500.00,
      pricingType: PricingType.QUOTE,
      unit: "quote based / sq ft",
      imageUrl: "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?auto=format&fit=crop&w=600&q=80",
      isPopular: false,
      activeCount: 15,
      commissionRatePercent: 10.00,
    },
    {
      slug: "welding",
      nameEn: "Welding & Fabrication",
      nameHi: "वेल्डिंग व फैब्रिकेशन",
      iconName: "Flame",
      descriptionEn: "Iron gate welding, window grill repair, tin shed fabrication, railing fixing & metal staircase fabrication.",
      descriptionHi: "मेन गेट वेल्डिंग, ग्रिल रिपेयर, टिन शेड व रेलिंग फैब्रिकेशन।",
      startingPrice: 349.00,
      pricingType: PricingType.FIXED,
      unit: "per visit / task",
      imageUrl: "https://images.unsplash.com/photo-1504917599217-d4dc5ebe6122?auto=format&fit=crop&w=600&q=80",
      isPopular: false,
      activeCount: 17,
      commissionRatePercent: 10.00,
    },
    {
      slug: "glass-work",
      nameEn: "Glass Work & Aluminium",
      nameHi: "ग्लास व एल्युमिनियम कार्य",
      iconName: "Maximize",
      descriptionEn: "Aluminium sliding windows, toughened glass partition, mirror mounting, door channel repair & mesh net replacement.",
      descriptionHi: "एल्युमिनियम खिड़की, टफन्ड ग्लास पार्टीशन व मच्छर जाली नेट।",
      startingPrice: 499.00,
      pricingType: PricingType.QUOTE,
      unit: "quote based",
      imageUrl: "https://images.unsplash.com/photo-1513694203232-719a280e022f?auto=format&fit=crop&w=600&q=80",
      isPopular: false,
      activeCount: 14,
      commissionRatePercent: 10.00,
    },
  ];

  const seededCategories: Record<string, string> = {};

  for (const cat of categoriesData) {
    const record = await prisma.serviceCategory.upsert({
      where: { slug: cat.slug },
      update: {
        nameEn: cat.nameEn,
        nameHi: cat.nameHi,
        iconName: cat.iconName,
        descriptionEn: cat.descriptionEn,
        descriptionHi: cat.descriptionHi,
        startingPrice: cat.startingPrice,
        pricingType: cat.pricingType,
        unit: cat.unit,
        imageUrl: cat.imageUrl,
        isPopular: cat.isPopular,
        activeCount: cat.activeCount,
        commissionRatePercent: cat.commissionRatePercent,
        isActive: true,
      },
      create: {
        slug: cat.slug,
        nameEn: cat.nameEn,
        nameHi: cat.nameHi,
        iconName: cat.iconName,
        descriptionEn: cat.descriptionEn,
        descriptionHi: cat.descriptionHi,
        startingPrice: cat.startingPrice,
        pricingType: cat.pricingType,
        unit: cat.unit,
        imageUrl: cat.imageUrl,
        isPopular: cat.isPopular,
        activeCount: cat.activeCount,
        commissionRatePercent: cat.commissionRatePercent,
        isActive: true,
      },
    });
    seededCategories[cat.slug] = record.id;
  }

  // ==========================================
  // 4. SEED STARTER SERVICES FOR LUCKNOW
  // ==========================================
  console.log("📋 Seeding Starter Services...");
  const starterServices = [
    {
      categorySlug: "plumbing",
      slug: "tap-repair-leakage",
      nameEn: "Tap Repair & Leakage Fixing",
      nameHi: "नल रिपेयर एवं लीकेज समाधान",
      descriptionEn: "Fixing dripping faucets, spindle replacement, washer change, and Teflon sealing for kitchen and bathroom taps.",
      descriptionHi: "टपकते नल, स्पिंडल बदलाव, वॉशर चेंज एवं टेफ्लॉन टेप सीलिंग।",
      price: 199.00,
      pricingType: PricingType.FIXED,
      unit: "per tap",
      estimatedDuration: "30-45 mins",
      isPopular: true,
      includedItems: [
        "Diagnostic inspection of faucet and valve",
        "Labor for spindle/washer/cartridge replacement",
        "Water pressure leak test after repair",
        "Cleaning of workspace around sink",
      ],
      excludedItems: [
        "Cost of new replacement faucet or ceramic disc cartridge (if full unit replacement is needed)",
      ],
      additionalChargesInfoEn: "Standard labor included. Any replacement brass spindle or tap body charged at published hardware MRP.",
      additionalChargesInfoHi: "मानक लेबर शामिल है। नया स्पिंडल अथवा नल हार्डवेयर एमआरपी पर देय होगा।",
    },
    {
      categorySlug: "plumbing",
      slug: "flush-tank-repair",
      nameEn: "Flush Tank Repair & Cistern Servicing",
      nameHi: "फ्लश टैंक रिपेयर एवं सिस्टर्न सुधार",
      descriptionEn: "Fixing continuous water running, ball-valve replacement, syphon repair for concealed or wall-mounted flush tanks.",
      descriptionHi: "लगातार पानी बहने, बॉल वाल्व एवं साइफन किट रिपेयर।",
      price: 299.00,
      pricingType: PricingType.FIXED,
      unit: "per unit",
      estimatedDuration: "45 mins",
      isPopular: true,
      includedItems: [
        "Flusher mechanism diagnosis",
        "Float ball and inlet valve calibration",
        "Labour for siphon kit replacement",
        "Overflow pipe alignment test",
      ],
      excludedItems: [
        "Cost of replacement siphon kit or inlet valve hardware",
      ],
      additionalChargesInfoEn: "Labour covers complete servicing. Spare internal flusher parts charged as per actuals.",
      additionalChargesInfoHi: "लेबर चार्ज शामिल है। स्पेयर पार्ट्स अतिरिक्त देय होंगे।",
    },
    {
      categorySlug: "electrician",
      slug: "ceiling-fan-installation",
      nameEn: "Ceiling Fan Installation & Repair",
      nameHi: "सीलिंग फैन फिटिंग व रिपेयर",
      descriptionEn: "Ceiling fan hanging with safety pin, downrod assembly, regulator wire connection, capacitor testing & speed balance.",
      descriptionHi: "पंखा इंस्टालेशन, हैंगिंग रॉड असेंबली, रेगुलेटर व कैपेसिटर जांच।",
      price: 199.00,
      pricingType: PricingType.FIXED,
      unit: "per fan",
      estimatedDuration: "30-45 mins",
      isPopular: true,
      includedItems: [
        "Unboxing and safety hook assembly",
        "Blade balance calibration and wobble check",
        "Capacitor health test",
      ],
      excludedItems: [
        "Cost of fan, step regulator, or additional wiring length > 2 meters",
      ],
      additionalChargesInfoEn: "Hook reinforcement or anchor bolt installation charged at ₹50 if required.",
      additionalChargesInfoHi: "यदि नया हुक या एंकर बोल्ट लगाना पड़े तो ₹50 अतिरिक्त होगा।",
    },
    {
      categorySlug: "electrician",
      slug: "switchboard-repair-mcb",
      nameEn: "Switchboard & MCB Tripping Fix",
      nameHi: "स्विच बोर्ड व एमसीबी ट्रिपिंग सुधार",
      descriptionEn: "Diagnosing short circuits, burned switch/socket replacement, 16A power point repair for geyser/AC, and MCB breaker resetting.",
      descriptionHi: "शॉर्ट सर्किट डायग्नोसिस, जला हुआ स्विच/सॉकेट बदलाव व एमसीबी समाधान।",
      price: 149.00,
      pricingType: PricingType.FIXED,
      unit: "per board",
      estimatedDuration: "30 mins",
      isPopular: true,
      includedItems: [
        "Voltage testing and phase-neutral check",
        "Tightening of loose spark wires",
        "Labor to replace up to 2 modular switch/socket points",
      ],
      excludedItems: [
        "Replacement modular switches, sockets, or MCB breakers",
      ],
      additionalChargesInfoEn: "Hardware components (Anchor Roma, Havells, Schneider) billed at MRP.",
      additionalChargesInfoHi: "स्विच/सॉकेट हार्डवेयर एमआरपी पर देय होगा।",
    },
    {
      categorySlug: "mason-mistri",
      slug: "master-mistri-daily-wage",
      nameEn: "Master Mason / Rajmistri (Full Day)",
      nameHi: "राजमिस्त्री कार्य (पूरा दिन 8 घंटे)",
      descriptionEn: "Skilled master mason for 8-hour shift. Expert in 9-inch/4.5-inch brick masonry, plastering, lintel shuttering, and tile setting.",
      descriptionHi: "कुशल राजमिस्त्री 8 घंटे की शिफ्ट हेतु। ईंट चिनाई, प्लास्टर व निर्माण कार्य।",
      price: 850.00,
      pricingType: PricingType.DAILY_WAGE,
      unit: "per 8-hr shift",
      estimatedDuration: "8 hours (9 AM - 5 PM)",
      isPopular: true,
      includedItems: [
        "Dedicated skilled workmanship for 8 hours",
        "Level pipe calibration, plumb bob alignment",
        "Supervision of mortar mixing quality",
      ],
      excludedItems: [
        "Construction materials (cement, coarse sand/morrum, bricks)",
        "Scaffolding (balli/patra) for heights above 10 feet",
      ],
      additionalChargesInfoEn: "Standard 8-hour shift with 1-hour lunch. Overtime past 5 PM charged at ₹120/hr.",
      additionalChargesInfoHi: "मानक 8 घंटे शिफ्ट। 5 बजे के बाद ओवरटाइम ₹120 प्रति घंटा।",
    },
    {
      categorySlug: "labour-beldar",
      slug: "construction-helper-labour",
      nameEn: "Construction Helper / Labour (Full Day)",
      nameHi: "दैनिक मजदूर / हेल्पर (पूरा दिन 8 घंटे)",
      descriptionEn: "Hardworking construction helper for cement-mortar mixing, carrying bricks, moving debris, site digging, and surface curing.",
      descriptionHi: "मसाला मिलाने, ईंट ढुलाई, मलबा सफाई एवं निर्माण सहायता हेतु मजदूर।",
      price: 550.00,
      pricingType: PricingType.DAILY_WAGE,
      unit: "per 8-hr shift",
      estimatedDuration: "8 hours (9 AM - 5 PM)",
      isPopular: true,
      includedItems: [
        "Physical labor for 8 hours on site",
        "Mortar mixing with pan/trowel",
        "Material transport within site boundary",
      ],
      excludedItems: [
        "Wheelbarrow or motorized debris disposal trucks",
      ],
      additionalChargesInfoEn: "Overtime past 8-hour shift charged at ₹80/hr.",
      additionalChargesInfoHi: "8 घंटे के बाद ओवरटाइम ₹80 प्रति घंटा।",
    },
    {
      categorySlug: "painter",
      slug: "full-home-interior-painting",
      nameEn: "Full Home Interior Painting (Diagnostic Quote)",
      nameHi: "घर की आंतरिक पेंटिंग (निरीक्षण व कोटेशन)",
      descriptionEn: "On-site assessment for full house painting. Measurement of carpet area, wall moisture diagnosis, primer, double coat putty & luxury emulsion quote.",
      descriptionHi: "घर का ऑन-साइट मुआयना, दीवार नमी जांच एवं पारदर्शी कोटेशन।",
      price: 99.00,
      pricingType: PricingType.QUOTE,
      unit: "inspection quote",
      estimatedDuration: "45 mins inspection",
      isPopular: true,
      inspectionPrice: 99.00,
      includedItems: [
        "Laser-meter wall area measurement",
        "Wall dampness and moisture check",
        "Color swatch demonstration",
        "Itemized written quote with Asian Paints / Berger options",
      ],
      excludedItems: [
        "Actual painting execution (billed upon quotation approval)",
      ],
      additionalChargesInfoEn: "Diagnostic fee of ₹99 is adjusted into the final bill if quote is accepted.",
      additionalChargesInfoHi: "कोटेशन स्वीकृत होने पर ₹99 निरीक्षण शुल्क अंतिम बिल में समायोजित होगा।",
    },
    {
      categorySlug: "ac-service",
      slug: "split-ac-jet-service",
      nameEn: "Split AC Deep Jet Servicing",
      nameHi: "स्प्लिट एसी पावर जेट सर्विस",
      descriptionEn: "High-pressure power jet wash of cooling coils, blower wheel descaling, drain pipe flushing, and electrical amp-current testing.",
      descriptionHi: "हाई-प्रेशर जेट से कूलिंग कॉइल, ब्लोअर व ड्रेन पाइप की गहन सफाई।",
      price: 499.00,
      pricingType: PricingType.FIXED,
      unit: "per AC unit",
      estimatedDuration: "45 mins",
      isPopular: true,
      includedItems: [
        "Jacket-mounted indoor unit high-pressure jet wash",
        "Outdoor unit condenser fin cleaning",
        "Air filter and blower drum descaling",
        "Cooling temperature and gas pressure check",
      ],
      excludedItems: [
        "Gas refill/top-up or copper pipe brazing repair",
      ],
      additionalChargesInfoEn: "Any gas leakage fix or replacement capacitor charged at standardized rate-card.",
      additionalChargesInfoHi: "गैस रीफिल अथवा कैपेसिटर बदलाव मानक रेट कार्ड अनुसार देय।",
    },
  ];

  for (const svc of starterServices) {
    const categoryId = seededCategories[svc.categorySlug];
    if (!categoryId) {
      console.warn(`⚠️ Category not found for slug: ${svc.categorySlug}`);
      continue;
    }

    await prisma.service.upsert({
      where: { slug: svc.slug },
      update: {
        categoryId,
        nameEn: svc.nameEn,
        nameHi: svc.nameHi,
        descriptionEn: svc.descriptionEn,
        descriptionHi: svc.descriptionHi,
        price: svc.price,
        pricingType: svc.pricingType,
        unit: svc.unit,
        estimatedDuration: svc.estimatedDuration,
        isPopular: svc.isPopular,
        inspectionPrice: svc.inspectionPrice ?? null,
        includedItems: svc.includedItems,
        excludedItems: svc.excludedItems,
        additionalChargesInfoEn: svc.additionalChargesInfoEn,
        additionalChargesInfoHi: svc.additionalChargesInfoHi,
        isActive: true,
      },
      create: {
        categoryId,
        slug: svc.slug,
        nameEn: svc.nameEn,
        nameHi: svc.nameHi,
        descriptionEn: svc.descriptionEn,
        descriptionHi: svc.descriptionHi,
        price: svc.price,
        pricingType: svc.pricingType,
        unit: svc.unit,
        estimatedDuration: svc.estimatedDuration,
        isPopular: svc.isPopular,
        inspectionPrice: svc.inspectionPrice ?? null,
        includedItems: svc.includedItems,
        excludedItems: svc.excludedItems,
        additionalChargesInfoEn: svc.additionalChargesInfoEn,
        additionalChargesInfoHi: svc.additionalChargesInfoHi,
        isActive: true,
      },
    });
  }

  console.log("✅ Seed completed successfully! (Idempotent: verified safe to re-run)");
}

main()
  .catch((e) => {
    console.error("❌ Seed error:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
