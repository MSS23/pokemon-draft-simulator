-- 066: Trades & Free Agency Center, best-available auto-pick.
--
-- Everywhere
--   * is_league_commissioner is the one test for "is the commissioner": the user
--     settings.commissionerId names, else the draft host.
-- Trades
--   * Both teams must be in the trade's league: conferences share a draft, so
--     is_league_team reads league_teams (claims use it too).
--   * counter_trade closes an offer and sends the new one in one transaction.
--   * A trade is checked on BOTH teams (points, roster size, tier slots, price caps) and moves
--     both teams' budget_remaining by the difference (tiered drafts: no points).
--   * Accepting completes the trade in the same transaction when the league has no
--     review, and approving does too: a trade that does not fit stays as it was.
--     With a veto window (settings.tradeVetoHours, 0 or absent = none) it waits, and
--     approve_trade takes no veto once the window ended (trade_is_due).
--   * New offers and counters pass the same check (check_trade_internal), so a counter that
--     does not fit leaves the original open.
--   * trade_closed_reason: trades off, rosters locked, the season deadline and the
--     Sunday lock (settings.weeklyTradeDeadline, on unless false, in the league's
--     time zone). Checked on every offer, counter, competing offer and acceptance.
--   * trades.veto_ends_at saves the review a trade was accepted under: the end of its veto
--     window, or infinity when the commissioner must approve. Every check reads it, so a
--     later settings change neither reopens nor cuts short a review. It also records that the
--     acceptance passed the deadline check, so the trade still completes after the deadline.
--     NULL = accepted before 066: the league's current settings and deadline decide.
--   * system_settle_due_trades (service role, cron) completes accepted trades that
--     wait for nothing; one that no longer fits is cancelled with the reason.
--   * execute_trade (called by open tabs) completes a trade only when the cron would, also
--     for the commissioner, whose way past the lock, review or deadline is approve_trade.
--   * Each side gives at least one Pokemon.
--   * RLS: only an open proposal can be deleted, by whoever may cancel it.
-- Free agency
--   * settings.waiverPriority = 'inverse_standings' makes claims wait for the
--     weekly run. run_waiver_claims processes them in waiver_priority_order: the
--     league's own standings order, reversed.
--   * A claim's price is the draft's own (pokemon_tiers or the custom format), never one the
--     client sent. A built-in draft from before 2026-10-10 may have no rows: the app server
--     writes them from the format's price list (src/lib/draft-prices.ts, system_save_draft_prices)
--     before a claim, with the forme groups when it stored none. A draft that still has none
--     refuses claims, and so does a Pokemon outside settings.allowedPokemonIds.
--   * A claim may not take back the Pokemon it drops: an auction refund could exceed its price.
--   * Tiered drafts: a claim needs a free slot in its tier and costs no points.
--   * settings.priceCaps hold after the draft: a claim may not break one either.
--   * process_waiver_claim (immediate claims) refuses in that mode; its checks
--     live in apply_waiver_claim_internal, shared by both.
--   * RLS: a claim can be queued only while the league takes weekly claims; a
--     pending claim is visible to its own team and the commissioner
--     only, and only a pending claim can be deleted (a deleted completed claim gave the
--     seasonal allowance back).
--   * At most 10 pending claims per team, one per Pokemon (waiver_claims_limit).
--   * Claims lock the draft, so two teams never get the same pick_order.
--   * system_waiver_leagues (service role, cron) lists leagues with claims waiting.
-- Draft
--   * resolve_draft_pick_rule: in a custom pool an id and a name must be the same Pokemon
--     (pokemon_catalogue), for picks, queue picks, nominations and claims, so a cheap name
--     cannot price an expensive Pokemon.
--   * system_make_pick refuses a queued Pokemon after which a roster that can still be
--     filled no longer can (pick_strands_roster).
--   * system_autopick_best: the most expensive Pokemon the team can afford
--     while its roster can still be filled, within its points or tier slots, price caps
--     and one forme per species (settings.formePricing, exclusive).
--
-- App
--   * league_moves_ready tells the settings page that all of this is installed.
--
-- Idempotent. One new column (trades.veto_ends_at) and one new table
-- (pokemon_catalogue, not read by the app); the app works without either; every setting is an optional JSON key.

ALTER TABLE public.trades ADD COLUMN IF NOT EXISTS veto_ends_at timestamptz;
COMMENT ON COLUMN public.trades.veto_ends_at IS
  'Set by respond_to_trade on acceptance: when the veto window ends, infinity = the commissioner must approve. NULL = not accepted, or accepted before 066.';

-- ---------------------------------------------------------------------------
-- pokemon_catalogue: every draftable id with its catalogue slug, from public/data
-- (species and forms). Server functions only. A test compares it with those files;
-- when they gain Pokemon, add the new ones in a new migration, same id:slug form.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pokemon_catalogue (id text PRIMARY KEY, name text NOT NULL);
ALTER TABLE public.pokemon_catalogue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pokemon_catalogue FROM PUBLIC, anon, authenticated;
INSERT INTO public.pokemon_catalogue (id, name)
SELECT split_part(e, ':', 1), split_part(e, ':', 2) FROM regexp_split_to_table('
1:bulbasaur 2:ivysaur 3:venusaur 4:charmander 5:charmeleon 6:charizard 7:squirtle 8:wartortle 9:blastoise 10:caterpie
11:metapod 12:butterfree 13:weedle 14:kakuna 15:beedrill 16:pidgey 17:pidgeotto 18:pidgeot 19:rattata 20:raticate
21:spearow 22:fearow 23:ekans 24:arbok 25:pikachu 26:raichu 27:sandshrew 28:sandslash 29:nidoran-f 30:nidorina
31:nidoqueen 32:nidoran-m 33:nidorino 34:nidoking 35:clefairy 36:clefable 37:vulpix 38:ninetales 39:jigglypuff
40:wigglytuff 41:zubat 42:golbat 43:oddish 44:gloom 45:vileplume 46:paras 47:parasect 48:venonat 49:venomoth
50:diglett 51:dugtrio 52:meowth 53:persian 54:psyduck 55:golduck 56:mankey 57:primeape 58:growlithe 59:arcanine
60:poliwag 61:poliwhirl 62:poliwrath 63:abra 64:kadabra 65:alakazam 66:machop 67:machoke 68:machamp 69:bellsprout
70:weepinbell 71:victreebel 72:tentacool 73:tentacruel 74:geodude 75:graveler 76:golem 77:ponyta 78:rapidash
79:slowpoke 80:slowbro 81:magnemite 82:magneton 83:farfetchd 84:doduo 85:dodrio 86:seel 87:dewgong 88:grimer 89:muk
90:shellder 91:cloyster 92:gastly 93:haunter 94:gengar 95:onix 96:drowzee 97:hypno 98:krabby 99:kingler 100:voltorb
101:electrode 102:exeggcute 103:exeggutor 104:cubone 105:marowak 106:hitmonlee 107:hitmonchan 108:lickitung
109:koffing 110:weezing 111:rhyhorn 112:rhydon 113:chansey 114:tangela 115:kangaskhan 116:horsea 117:seadra
118:goldeen 119:seaking 120:staryu 121:starmie 122:mr-mime 123:scyther 124:jynx 125:electabuzz 126:magmar 127:pinsir
128:tauros 129:magikarp 130:gyarados 131:lapras 132:ditto 133:eevee 134:vaporeon 135:jolteon 136:flareon 137:porygon
138:omanyte 139:omastar 140:kabuto 141:kabutops 142:aerodactyl 143:snorlax 144:articuno 145:zapdos 146:moltres
147:dratini 148:dragonair 149:dragonite 150:mewtwo 151:mew 152:chikorita 153:bayleef 154:meganium 155:cyndaquil
156:quilava 157:typhlosion 158:totodile 159:croconaw 160:feraligatr 161:sentret 162:furret 163:hoothoot 164:noctowl
165:ledyba 166:ledian 167:spinarak 168:ariados 169:crobat 170:chinchou 171:lanturn 172:pichu 173:cleffa 174:igglybuff
175:togepi 176:togetic 177:natu 178:xatu 179:mareep 180:flaaffy 181:ampharos 182:bellossom 183:marill 184:azumarill
185:sudowoodo 186:politoed 187:hoppip 188:skiploom 189:jumpluff 190:aipom 191:sunkern 192:sunflora 193:yanma
194:wooper 195:quagsire 196:espeon 197:umbreon 198:murkrow 199:slowking 200:misdreavus 201:unown 202:wobbuffet
203:girafarig 204:pineco 205:forretress 206:dunsparce 207:gligar 208:steelix 209:snubbull 210:granbull 211:qwilfish
212:scizor 213:shuckle 214:heracross 215:sneasel 216:teddiursa 217:ursaring 218:slugma 219:magcargo 220:swinub
221:piloswine 222:corsola 223:remoraid 224:octillery 225:delibird 226:mantine 227:skarmory 228:houndour 229:houndoom
230:kingdra 231:phanpy 232:donphan 233:porygon2 234:stantler 235:smeargle 236:tyrogue 237:hitmontop 238:smoochum
239:elekid 240:magby 241:miltank 242:blissey 243:raikou 244:entei 245:suicune 246:larvitar 247:pupitar 248:tyranitar
249:lugia 250:ho-oh 251:celebi 252:treecko 253:grovyle 254:sceptile 255:torchic 256:combusken 257:blaziken 258:mudkip
259:marshtomp 260:swampert 261:poochyena 262:mightyena 263:zigzagoon 264:linoone 265:wurmple 266:silcoon 267:beautifly
268:cascoon 269:dustox 270:lotad 271:lombre 272:ludicolo 273:seedot 274:nuzleaf 275:shiftry 276:taillow 277:swellow
278:wingull 279:pelipper 280:ralts 281:kirlia 282:gardevoir 283:surskit 284:masquerain 285:shroomish 286:breloom
287:slakoth 288:vigoroth 289:slaking 290:nincada 291:ninjask 292:shedinja 293:whismur 294:loudred 295:exploud
296:makuhita 297:hariyama 298:azurill 299:nosepass 300:skitty 301:delcatty 302:sableye 303:mawile 304:aron 305:lairon
306:aggron 307:meditite 308:medicham 309:electrike 310:manectric 311:plusle 312:minun 313:volbeat 314:illumise
315:roselia 316:gulpin 317:swalot 318:carvanha 319:sharpedo 320:wailmer 321:wailord 322:numel 323:camerupt 324:torkoal
325:spoink 326:grumpig 327:spinda 328:trapinch 329:vibrava 330:flygon 331:cacnea 332:cacturne 333:swablu 334:altaria
335:zangoose 336:seviper 337:lunatone 338:solrock 339:barboach 340:whiscash 341:corphish 342:crawdaunt 343:baltoy
344:claydol 345:lileep 346:cradily 347:anorith 348:armaldo 349:feebas 350:milotic 351:castform 352:kecleon 353:shuppet
354:banette 355:duskull 356:dusclops 357:tropius 358:chimecho 359:absol 360:wynaut 361:snorunt 362:glalie 363:spheal
364:sealeo 365:walrein 366:clamperl 367:huntail 368:gorebyss 369:relicanth 370:luvdisc 371:bagon 372:shelgon
373:salamence 374:beldum 375:metang 376:metagross 377:regirock 378:regice 379:registeel 380:latias 381:latios
382:kyogre 383:groudon 384:rayquaza 385:jirachi 386:deoxys-normal 387:turtwig 388:grotle 389:torterra 390:chimchar
391:monferno 392:infernape 393:piplup 394:prinplup 395:empoleon 396:starly 397:staravia 398:staraptor 399:bidoof
400:bibarel 401:kricketot 402:kricketune 403:shinx 404:luxio 405:luxray 406:budew 407:roserade 408:cranidos
409:rampardos 410:shieldon 411:bastiodon 412:burmy 413:wormadam-plant 414:mothim 415:combee 416:vespiquen
417:pachirisu 418:buizel 419:floatzel 420:cherubi 421:cherrim 422:shellos 423:gastrodon 424:ambipom 425:drifloon
426:drifblim 427:buneary 428:lopunny 429:mismagius 430:honchkrow 431:glameow 432:purugly 433:chingling 434:stunky
435:skuntank 436:bronzor 437:bronzong 438:bonsly 439:mime-jr 440:happiny 441:chatot 442:spiritomb 443:gible 444:gabite
445:garchomp 446:munchlax 447:riolu 448:lucario 449:hippopotas 450:hippowdon 451:skorupi 452:drapion 453:croagunk
454:toxicroak 455:carnivine 456:finneon 457:lumineon 458:mantyke 459:snover 460:abomasnow 461:weavile 462:magnezone
463:lickilicky 464:rhyperior 465:tangrowth 466:electivire 467:magmortar 468:togekiss 469:yanmega 470:leafeon
471:glaceon 472:gliscor 473:mamoswine 474:porygon-z 475:gallade 476:probopass 477:dusknoir 478:froslass 479:rotom
480:uxie 481:mesprit 482:azelf 483:dialga 484:palkia 485:heatran 486:regigigas 487:giratina-altered 488:cresselia
489:phione 490:manaphy 491:darkrai 492:shaymin-land 493:arceus 494:victini 495:snivy 496:servine 497:serperior
498:tepig 499:pignite 500:emboar 501:oshawott 502:dewott 503:samurott 504:patrat 505:watchog 506:lillipup 507:herdier
508:stoutland 509:purrloin 510:liepard 511:pansage 512:simisage 513:pansear 514:simisear 515:panpour 516:simipour
517:munna 518:musharna 519:pidove 520:tranquill 521:unfezant 522:blitzle 523:zebstrika 524:roggenrola 525:boldore
526:gigalith 527:woobat 528:swoobat 529:drilbur 530:excadrill 531:audino 532:timburr 533:gurdurr 534:conkeldurr
535:tympole 536:palpitoad 537:seismitoad 538:throh 539:sawk 540:sewaddle 541:swadloon 542:leavanny 543:venipede
544:whirlipede 545:scolipede 546:cottonee 547:whimsicott 548:petilil 549:lilligant 550:basculin-red-striped
551:sandile 552:krokorok 553:krookodile 554:darumaka 555:darmanitan-standard 556:maractus 557:dwebble 558:crustle
559:scraggy 560:scrafty 561:sigilyph 562:yamask 563:cofagrigus 564:tirtouga 565:carracosta 566:archen 567:archeops
568:trubbish 569:garbodor 570:zorua 571:zoroark 572:minccino 573:cinccino 574:gothita 575:gothorita 576:gothitelle
577:solosis 578:duosion 579:reuniclus 580:ducklett 581:swanna 582:vanillite 583:vanillish 584:vanilluxe 585:deerling
586:sawsbuck 587:emolga 588:karrablast 589:escavalier 590:foongus 591:amoonguss 592:frillish 593:jellicent
594:alomomola 595:joltik 596:galvantula 597:ferroseed 598:ferrothorn 599:klink 600:klang 601:klinklang 602:tynamo
603:eelektrik 604:eelektross 605:elgyem 606:beheeyem 607:litwick 608:lampent 609:chandelure 610:axew 611:fraxure
612:haxorus 613:cubchoo 614:beartic 615:cryogonal 616:shelmet 617:accelgor 618:stunfisk 619:mienfoo 620:mienshao
621:druddigon 622:golett 623:golurk 624:pawniard 625:bisharp 626:bouffalant 627:rufflet 628:braviary 629:vullaby
630:mandibuzz 631:heatmor 632:durant 633:deino 634:zweilous 635:hydreigon 636:larvesta 637:volcarona 638:cobalion
639:terrakion 640:virizion 641:tornadus-incarnate 642:thundurus-incarnate 643:reshiram 644:zekrom
645:landorus-incarnate 646:kyurem 647:keldeo-ordinary 648:meloetta-aria 649:genesect 650:chespin 651:quilladin
652:chesnaught 653:fennekin 654:braixen 655:delphox 656:froakie 657:frogadier 658:greninja 659:bunnelby 660:diggersby
661:fletchling 662:fletchinder 663:talonflame 664:scatterbug 665:spewpa 666:vivillon 667:litleo 668:pyroar 669:flabebe
670:floette 671:florges 672:skiddo 673:gogoat 674:pancham 675:pangoro 676:furfrou 677:espurr 678:meowstic-male
679:honedge 680:doublade 681:aegislash-shield 682:spritzee 683:aromatisse 684:swirlix 685:slurpuff 686:inkay
687:malamar 688:binacle 689:barbaracle 690:skrelp 691:dragalge 692:clauncher 693:clawitzer 694:helioptile
695:heliolisk 696:tyrunt 697:tyrantrum 698:amaura 699:aurorus 700:sylveon 701:hawlucha 702:dedenne 703:carbink
704:goomy 705:sliggoo 706:goodra 707:klefki 708:phantump 709:trevenant 710:pumpkaboo-average 711:gourgeist-average
712:bergmite 713:avalugg 714:noibat 715:noivern 716:xerneas 717:yveltal 718:zygarde-50 719:diancie 720:hoopa
721:volcanion 722:rowlet 723:dartrix 724:decidueye 725:litten 726:torracat 727:incineroar 728:popplio 729:brionne
730:primarina 731:pikipek 732:trumbeak 733:toucannon 734:yungoos 735:gumshoos 736:grubbin 737:charjabug 738:vikavolt
739:crabrawler 740:crabominable 741:oricorio-baile 742:cutiefly 743:ribombee 744:rockruff 745:lycanroc-midday
746:wishiwashi-solo 747:mareanie 748:toxapex 749:mudbray 750:mudsdale 751:dewpider 752:araquanid 753:fomantis
754:lurantis 755:morelull 756:shiinotic 757:salandit 758:salazzle 759:stufful 760:bewear 761:bounsweet 762:steenee
763:tsareena 764:comfey 765:oranguru 766:passimian 767:wimpod 768:golisopod 769:sandygast 770:palossand 771:pyukumuku
772:type-null 773:silvally 774:minior-red-meteor 775:komala 776:turtonator 777:togedemaru 778:mimikyu-disguised
779:bruxish 780:drampa 781:dhelmise 782:jangmo-o 783:hakamo-o 784:kommo-o 785:tapu-koko 786:tapu-lele 787:tapu-bulu
788:tapu-fini 789:cosmog 790:cosmoem 791:solgaleo 792:lunala 793:nihilego 794:buzzwole 795:pheromosa 796:xurkitree
797:celesteela 798:kartana 799:guzzlord 800:necrozma 801:magearna 802:marshadow 803:poipole 804:naganadel
805:stakataka 806:blacephalon 807:zeraora 808:meltan 809:melmetal 810:grookey 811:thwackey 812:rillaboom 813:scorbunny
814:raboot 815:cinderace 816:sobble 817:drizzile 818:inteleon 819:skwovet 820:greedent 821:rookidee 822:corvisquire
823:corviknight 824:blipbug 825:dottler 826:orbeetle 827:nickit 828:thievul 829:gossifleur 830:eldegoss 831:wooloo
832:dubwool 833:chewtle 834:drednaw 835:yamper 836:boltund 837:rolycoly 838:carkol 839:coalossal 840:applin
841:flapple 842:appletun 843:silicobra 844:sandaconda 845:cramorant 846:arrokuda 847:barraskewda 848:toxel
849:toxtricity-amped 850:sizzlipede 851:centiskorch 852:clobbopus 853:grapploct 854:sinistea 855:polteageist
856:hatenna 857:hattrem 858:hatterene 859:impidimp 860:morgrem 861:grimmsnarl 862:obstagoon 863:perrserker 864:cursola
865:sirfetchd 866:mr-rime 867:runerigus 868:milcery 869:alcremie 870:falinks 871:pincurchin 872:snom 873:frosmoth
874:stonjourner 875:eiscue-ice 876:indeedee-male 877:morpeko-full-belly 878:cufant 879:copperajah 880:dracozolt
881:arctozolt 882:dracovish 883:arctovish 884:duraludon 885:dreepy 886:drakloak 887:dragapult 888:zacian 889:zamazenta
890:eternatus 891:kubfu 892:urshifu-single-strike 893:zarude 894:regieleki 895:regidrago 896:glastrier 897:spectrier
898:calyrex 899:wyrdeer 900:kleavor 901:ursaluna 902:basculegion-male 903:sneasler 904:overqwil 905:enamorus-incarnate
906:sprigatito 907:floragato 908:meowscarada 909:fuecoco 910:crocalor 911:skeledirge 912:quaxly 913:quaxwell
914:quaquaval 915:lechonk 916:oinkologne-male 917:tarountula 918:spidops 919:nymble 920:lokix 921:pawmi 922:pawmo
923:pawmot 924:tandemaus 925:maushold-family-of-four 926:fidough 927:dachsbun 928:smoliv 929:dolliv 930:arboliva
931:squawkabilly-green-plumage 932:nacli 933:naclstack 934:garganacl 935:charcadet 936:armarouge 937:ceruledge
938:tadbulb 939:bellibolt 940:wattrel 941:kilowattrel 942:maschiff 943:mabosstiff 944:shroodle 945:grafaiai
946:bramblin 947:brambleghast 948:toedscool 949:toedscruel 950:klawf 951:capsakid 952:scovillain 953:rellor 954:rabsca
955:flittle 956:espathra 957:tinkatink 958:tinkatuff 959:tinkaton 960:wiglett 961:wugtrio 962:bombirdier 963:finizen
964:palafin-zero 965:varoom 966:revavroom 967:cyclizar 968:orthworm 969:glimmet 970:glimmora 971:greavard
972:houndstone 973:flamigo 974:cetoddle 975:cetitan 976:veluza 977:dondozo 978:tatsugiri-curly 979:annihilape
980:clodsire 981:farigiraf 982:dudunsparce-two-segment 983:kingambit 984:great-tusk 985:scream-tail 986:brute-bonnet
987:flutter-mane 988:slither-wing 989:sandy-shocks 990:iron-treads 991:iron-bundle 992:iron-hands 993:iron-jugulis
994:iron-moth 995:iron-thorns 996:frigibax 997:arctibax 998:baxcalibur 999:gimmighoul 1000:gholdengo 1001:wo-chien
1002:chien-pao 1003:ting-lu 1004:chi-yu 1005:roaring-moon 1006:iron-valiant 1007:koraidon 1008:miraidon
1009:walking-wake 1010:iron-leaves 1011:dipplin 1012:poltchageist 1013:sinistcha 1014:okidogi 1015:munkidori
1016:fezandipiti 1017:ogerpon 1018:archaludon 1019:hydrapple 1020:gouging-fire 1021:raging-bolt 1022:iron-boulder
1023:iron-crown 1024:terapagos 1025:pecharunt 10001:deoxys-attack 10002:deoxys-defense 10003:deoxys-speed
10004:wormadam-sandy 10005:wormadam-trash 10006:shaymin-sky 10007:giratina-origin 10008:rotom-heat 10009:rotom-wash
10010:rotom-frost 10011:rotom-fan 10012:rotom-mow 10013:castform-sunny 10014:castform-rainy 10015:castform-snowy
10016:basculin-blue-striped 10017:darmanitan-zen 10018:meloetta-pirouette 10019:tornadus-therian
10020:thundurus-therian 10021:landorus-therian 10022:kyurem-black 10023:kyurem-white 10024:keldeo-resolute
10025:meowstic-female 10026:aegislash-blade 10027:pumpkaboo-small 10028:pumpkaboo-large 10029:pumpkaboo-super
10030:gourgeist-small 10031:gourgeist-large 10032:gourgeist-super 10033:venusaur-mega 10034:charizard-mega-x
10035:charizard-mega-y 10036:blastoise-mega 10037:alakazam-mega 10038:gengar-mega 10039:kangaskhan-mega
10040:pinsir-mega 10041:gyarados-mega 10042:aerodactyl-mega 10043:mewtwo-mega-x 10044:mewtwo-mega-y
10045:ampharos-mega 10046:scizor-mega 10047:heracross-mega 10048:houndoom-mega 10049:tyranitar-mega
10050:blaziken-mega 10051:gardevoir-mega 10052:mawile-mega 10053:aggron-mega 10054:medicham-mega 10055:manectric-mega
10056:banette-mega 10057:absol-mega 10058:garchomp-mega 10059:lucario-mega 10060:abomasnow-mega 10061:floette-eternal
10062:latias-mega 10063:latios-mega 10064:swampert-mega 10065:sceptile-mega 10066:sableye-mega 10067:altaria-mega
10068:gallade-mega 10069:audino-mega 10070:sharpedo-mega 10071:slowbro-mega 10072:steelix-mega 10073:pidgeot-mega
10074:glalie-mega 10075:diancie-mega 10076:metagross-mega 10077:kyogre-primal 10078:groudon-primal 10079:rayquaza-mega
10086:hoopa-unbound 10087:camerupt-mega 10088:lopunny-mega 10089:salamence-mega 10090:beedrill-mega
10091:rattata-alola 10092:raticate-alola 10100:raichu-alola 10101:sandshrew-alola 10102:sandslash-alola
10103:vulpix-alola 10104:ninetales-alola 10105:diglett-alola 10106:dugtrio-alola 10107:meowth-alola
10108:persian-alola 10109:geodude-alola 10110:graveler-alola 10111:golem-alola 10112:grimer-alola 10113:muk-alola
10114:exeggutor-alola 10115:marowak-alola 10116:greninja-battle-bond 10117:greninja-ash
10118:zygarde-10-power-construct 10119:zygarde-50-power-construct 10120:zygarde-complete 10123:oricorio-pom-pom
10124:oricorio-pau 10125:oricorio-sensu 10126:lycanroc-midnight 10127:wishiwashi-school 10136:minior-red
10143:mimikyu-busted 10151:rockruff-own-tempo 10152:lycanroc-dusk 10155:necrozma-dusk 10156:necrozma-dawn
10157:necrozma-ultra 10161:meowth-galar 10162:ponyta-galar 10163:rapidash-galar 10164:slowpoke-galar
10165:slowbro-galar 10166:farfetchd-galar 10167:weezing-galar 10168:mr-mime-galar 10169:articuno-galar
10170:zapdos-galar 10171:moltres-galar 10172:slowking-galar 10173:corsola-galar 10174:zigzagoon-galar
10175:linoone-galar 10176:darumaka-galar 10177:darmanitan-galar-standard 10178:darmanitan-galar-zen 10179:yamask-galar
10180:stunfisk-galar 10181:zygarde-10 10182:cramorant-gulping 10183:cramorant-gorging 10184:toxtricity-low-key
10185:eiscue-noice 10186:indeedee-female 10187:morpeko-hangry 10188:zacian-crowned 10189:zamazenta-crowned
10191:urshifu-rapid-strike 10193:calyrex-ice 10194:calyrex-shadow 10229:growlithe-hisui 10230:arcanine-hisui
10231:voltorb-hisui 10232:electrode-hisui 10233:typhlosion-hisui 10234:qwilfish-hisui 10235:sneasel-hisui
10236:samurott-hisui 10237:lilligant-hisui 10238:zorua-hisui 10239:zoroark-hisui 10240:braviary-hisui
10241:sliggoo-hisui 10242:goodra-hisui 10243:avalugg-hisui 10244:decidueye-hisui 10245:dialga-origin
10246:palkia-origin 10247:basculin-white-striped 10248:basculegion-female 10249:enamorus-therian
10250:tauros-paldea-combat-breed 10251:tauros-paldea-blaze-breed 10252:tauros-paldea-aqua-breed 10253:wooper-paldea
10254:oinkologne-female 10256:palafin-hero 10258:tatsugiri-droopy 10259:tatsugiri-stretchy
10260:squawkabilly-blue-plumage 10261:squawkabilly-yellow-plumage 10262:squawkabilly-white-plumage
10272:ursaluna-bloodmoon 10273:ogerpon-wellspring-mask 10274:ogerpon-hearthflame-mask 10275:ogerpon-cornerstone-mask
10276:terapagos-terastal 10277:terapagos-stellar 10278:clefable-mega 10279:victreebel-mega 10280:starmie-mega
10281:dragonite-mega 10282:meganium-mega 10283:feraligatr-mega 10284:skarmory-mega 10285:froslass-mega
10286:emboar-mega 10287:excadrill-mega 10288:scolipede-mega 10289:scrafty-mega 10290:eelektross-mega
10291:chandelure-mega 10292:chesnaught-mega 10293:delphox-mega 10294:greninja-mega 10295:pyroar-mega
10296:floette-mega 10297:malamar-mega 10298:barbaracle-mega 10299:dragalge-mega 10300:hawlucha-mega 10301:zygarde-mega
10302:drampa-mega 10303:falinks-mega 10304:raichu-mega-x 10305:raichu-mega-y 10306:chimecho-mega 10307:absol-mega-z
10308:staraptor-mega 10309:garchomp-mega-z 10310:lucario-mega-z 10311:heatran-mega 10312:darkrai-mega
10313:golurk-mega 10314:meowstic-male-mega 10315:crabominable-mega 10316:golisopod-mega 10317:magearna-mega
10319:zeraora-mega 10320:scovillain-mega 10321:glimmora-mega 10322:tatsugiri-curly-mega 10323:tatsugiri-droopy-mega
10324:tatsugiri-stretchy-mega 10325:baxcalibur-mega 10326:meowstic-female-mega
', '\s+') e WHERE e <> ''
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name;

-- ---------------------------------------------------------------------------
-- resolve_draft_pick_rule: 20261029120000 body. Custom pools are priced by name, so the name
-- must be the catalogue's for that id, or a cheap name would price an expensive Pokemon.
-- Every pick, nomination and claim asks this function.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.resolve_draft_pick_rule(
  p_draft_id UUID,
  p_pokemon_id TEXT,
  p_pokemon_name TEXT,
  p_submitted_cost INTEGER
) RETURNS TABLE (
  source_cost INTEGER,
  tier_name TEXT,
  tier_cap INTEGER,
  is_tiered BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_tier JSONB;
  v_cost INTEGER;
  v_is_legal BOOLEAN;
  v_normalized_name TEXT;
BEGIN
  SELECT settings, custom_format_id INTO v_draft
  FROM public.drafts WHERE id = p_draft_id;
  IF NOT FOUND THEN RETURN; END IF;

  IF p_submitted_cost IS NULL OR p_submitted_cost < 0 OR p_submitted_cost > 5000 THEN
    RETURN;
  END IF;
  IF v_draft.custom_format_id IS NULL
     AND jsonb_typeof(v_draft.settings->'allowedPokemonIds') = 'array'
     AND jsonb_array_length(v_draft.settings->'allowedPokemonIds') > 0
     AND NOT ((v_draft.settings->'allowedPokemonIds') ? p_pokemon_id) THEN
    RETURN;
  END IF;
  v_normalized_name := regexp_replace(
    lower(replace(replace(p_pokemon_name, '♀', 'f'), '♂', 'm')),
    '[^a-z0-9]+', '', 'g'
  );

  IF v_draft.custom_format_id IS NOT NULL THEN
    IF v_normalized_name IS DISTINCT FROM (
      SELECT regexp_replace(c.name, '[^a-z0-9]+', '', 'g') FROM public.pokemon_catalogue c WHERE c.id = p_pokemon_id
    ) THEN RETURN; END IF;
    SELECT entry.value::INTEGER INTO v_cost
    FROM public.custom_formats format_row,
         LATERAL jsonb_each_text(format_row.pokemon_pricing::JSONB) entry
    WHERE format_row.id = v_draft.custom_format_id
      AND regexp_replace(
        lower(replace(replace(entry.key, '♀', 'f'), '♂', 'm')),
        '[^a-z0-9]+', '', 'g'
      ) = v_normalized_name
    LIMIT 1;
    IF v_cost IS NULL THEN RETURN; END IF;
  ELSE
    -- Built-in formats: /api/draft/create writes one pokemon_tiers row per
    -- species. No row means not pickable; never fall back to the client cost.
    -- Match on id only so a cheap species' name cannot price an expensive id.
    SELECT cost, is_legal INTO v_cost, v_is_legal
    FROM public.pokemon_tiers
    WHERE draft_id = p_draft_id AND pokemon_id = p_pokemon_id
    LIMIT 1;
    IF NOT FOUND OR NOT COALESCE(v_is_legal, FALSE) OR v_cost IS NULL THEN RETURN; END IF;
  END IF;

  is_tiered := COALESCE(v_draft.settings->>'scoringSystem', '') = 'tiered';
  source_cost := v_cost;
  tier_name := NULL;
  tier_cap := NULL;

  IF is_tiered THEN
    SELECT tier INTO v_tier
    FROM jsonb_array_elements(COALESCE(v_draft.settings #> '{tierConfig,tiers}', '[]'::JSONB)) tier
    WHERE v_cost >= COALESCE((tier->>'minCost')::INTEGER, 0)
    ORDER BY COALESCE((tier->>'minCost')::INTEGER, 0) DESC
    LIMIT 1;
    IF v_tier IS NULL THEN RETURN; END IF;
    tier_name := upper(trim(v_tier->>'name'));
    tier_cap := CASE
      WHEN v_tier ? 'slotsPerTeam' THEN (v_tier->>'slotsPerTeam')::INTEGER
      ELSE NULL -- legacy tiered drafts remain playable
    END;
  END IF;

  RETURN NEXT;
END;
$$;

-- ---------------------------------------------------------------------------
-- system_save_draft_prices: the prices the server worked out for a built-in draft that has
-- none (src/lib/draft-prices.ts), and with separately priced formes the species groups if
-- the draft stored none. One transaction under the draft lock, which picks and claims take
-- too, so no Pokemon is drafted between the groups and the locks on its other formes.
-- false = the draft had prices already.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.system_save_draft_prices(p_draft_id uuid, p_prices jsonb, p_groups jsonb DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_pricing JSONB;
  v_groups JSONB;
BEGIN
  SELECT settings->'formePricing' INTO v_pricing FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Draft not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.pokemon_tiers WHERE draft_id = p_draft_id) THEN RETURN false; END IF;

  IF v_pricing->>'mode' = 'separate' THEN
    v_groups := v_pricing->'groups';
    IF jsonb_typeof(v_groups) IS DISTINCT FROM 'object' OR v_groups = '{}'::JSONB THEN
      v_groups := COALESCE(p_groups, '{}'::JSONB);
      UPDATE public.drafts SET settings = jsonb_set(settings, '{formePricing,groups}', v_groups) WHERE id = p_draft_id;
    END IF;
    IF v_pricing->'exclusive' = 'false'::JSONB THEN v_groups := NULL; END IF;
  END IF;

  INSERT INTO public.pokemon_tiers (draft_id, pokemon_id, pokemon_name, cost, is_legal)
  SELECT p_draft_id, r.pokemon_id, r.pokemon_name, r.cost,
         -- As picks_forme_exclusivity (062) leaves them: the other formes of a drafted species are locked.
         EXISTS (SELECT 1 FROM public.picks o WHERE o.draft_id = p_draft_id AND o.pokemon_id = r.pokemon_id)
         OR NOT EXISTS (SELECT 1 FROM public.picks o
                         WHERE o.draft_id = p_draft_id AND v_groups->>o.pokemon_id = v_groups->>r.pokemon_id)
    FROM jsonb_to_recordset(p_prices) AS r(pokemon_id text, pokemon_name text, cost integer);
  RETURN true;
END;
$$;

-- 20260324114038 body; an empty commissionerId now counts as none. Signature unchanged.
CREATE OR REPLACE FUNCTION public.is_league_commissioner(p_league_id uuid, p_user_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM leagues l LEFT JOIN drafts d ON d.id = l.draft_id
     WHERE l.id = p_league_id
       AND COALESCE(NULLIF(l.settings->>'commissionerId', ''), d.host_id) = p_user_id
  );
$$;

-- Is this team in this league? Two conferences share one draft, so the draft alone does
-- not say. SECURITY DEFINER: the insert policies below call it.
CREATE OR REPLACE FUNCTION public.is_league_team(p_league_id uuid, p_team_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM league_teams lt
      JOIN leagues l ON l.id = lt.league_id
      JOIN teams t ON t.id = lt.team_id AND t.draft_id = l.draft_id
     WHERE lt.league_id = p_league_id AND lt.team_id = p_team_id
  );
$$;

-- settings.priceCaps as rows, read as draft_price_cap_error does. hi NULL = no upper bound.
CREATE OR REPLACE FUNCTION public.draft_price_caps(p_settings jsonb)
RETURNS TABLE (lo integer, hi integer, lim integer)
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((c->>'minCost')::numeric, 0)::integer,
         CASE WHEN jsonb_typeof(c->'maxCost') = 'number' THEN (c->>'maxCost')::numeric::integer END,
         (c->>'maxCount')::numeric::integer
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_settings->'priceCaps') = 'array' THEN p_settings->'priceCaps' ELSE '[]'::jsonb END) c
   WHERE jsonb_typeof(c) = 'object' AND jsonb_typeof(c->'maxCount') = 'number';
$$;

-- Why a roster change breaks a price cap; NULL = it does not. A cap that was already
-- broken refuses only a change that makes it worse. Same as priceCapsError() in
-- src/lib/trade-rules.ts.
CREATE OR REPLACE FUNCTION public.roster_price_cap_error(p_settings jsonb, p_before integer[], p_after integer[])
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT format('%s Pokemon at %s (limit %s)', n.after,
           CASE WHEN c.hi IS NULL THEN c.lo || '+ pts' WHEN c.hi = c.lo THEN c.lo || ' pts' ELSE c.lo || '-' || c.hi || ' pts' END, c.lim)
    FROM public.draft_price_caps(p_settings) c
    CROSS JOIN LATERAL (SELECT
      (SELECT COUNT(*) FROM unnest(p_before) x WHERE x >= c.lo AND (c.hi IS NULL OR x <= c.hi)) AS before,
      (SELECT COUNT(*) FROM unnest(p_after) x WHERE x >= c.lo AND (c.hi IS NULL OR x <= c.hi)) AS after) n
   WHERE n.after > c.lim AND n.after > n.before
   ORDER BY c.lo, c.hi, c.lim
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.trade_veto_hours(p_settings jsonb)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_settings->>'tradeVetoHours' ~ '^[0-9]{1,3}$' AND (p_settings->>'tradeVetoHours')::integer <= 168
    THEN (p_settings->>'tradeVetoHours')::integer ELSE 0 END;
$$;

-- A malformed week counts as no deadline: one bad league must not stop the cron.
CREATE OR REPLACE FUNCTION public.trade_deadline_passed(p_settings jsonb, p_week integer)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_settings->>'tradeDeadlineWeek' ~ '^[0-9]{1,4}$'
    THEN COALESCE(p_week, 1) > (p_settings->>'tradeDeadlineWeek')::integer ELSE false END;
$$;

-- Whether an accepted trade waits for nobody: approved, or its saved veto window (veto_ends_at)
-- is over. Then the cron completes it and nobody can veto it, whatever the league's settings say
-- now. An acceptance from before 066 saved nothing: it follows the current settings, and one that
-- is late or of unknown origin waits for the commissioner. Same as reviewState() in src/lib/trade-rules.ts.
CREATE OR REPLACE FUNCTION public.trade_is_due(p_trade public.trades, p_settings jsonb, p_week integer)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT p_trade.status = 'accepted' AND (
    p_trade.commissioner_approved IS TRUE
    OR (p_trade.commissioner_approved IS NULL AND p_trade.veto_ends_at <= NOW())
    OR (p_trade.commissioner_approved IS NULL AND p_trade.veto_ends_at IS NULL
        AND COALESCE(p_settings->>'requireCommissionerApproval', 'false') <> 'true'
        -- Accepted by the other team.
        AND p_trade.responded_by IS NOT NULL AND p_trade.responded_by::text IS DISTINCT FROM p_trade.proposed_by
        AND NOT public.trade_deadline_passed(p_settings, p_week)
        AND COALESCE(p_trade.responded_at, p_trade.updated_at) + make_interval(hours => public.trade_veto_hours(p_settings)) <= NOW()));
$$;

-- Same as leagueTimeZone() in src/lib/trade-deadline.ts: the league's zone, else the
-- draft's night pause zone, else UTC. A zone Postgres does not know is skipped.
CREATE OR REPLACE FUNCTION public.league_time_zone(p_league jsonb, p_draft jsonb)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_zone TEXT;
BEGIN
  FOREACH v_zone IN ARRAY ARRAY[p_league->>'timeZone', p_draft#>>'{quietHours,timeZone}'] LOOP
    -- 'GMT+3' is a POSIX zone to Postgres and an error to the browser.
    CONTINUE WHEN v_zone IS NULL OR v_zone !~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+)*$';
    BEGIN
      PERFORM NOW() AT TIME ZONE v_zone;
      RETURN v_zone;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  RETURN 'UTC';
END;
$$;

-- Why no offer may be made or accepted now; NULL = trading is open. The commissioner
-- passes a roster lock, and the deadlines only with settings.adminOverrideTradeDeadline.
CREATE OR REPLACE FUNCTION public.trade_closed_reason(p_league_id uuid, p_commissioner boolean, p_now timestamptz DEFAULT NOW())
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_league RECORD;
  v_zone   TEXT;
BEGIN
  SELECT COALESCE(l.settings, '{}'::jsonb) AS settings, l.current_week, d.settings AS draft_settings INTO v_league
    FROM leagues l LEFT JOIN drafts d ON d.id = l.draft_id WHERE l.id = p_league_id;
  IF NOT FOUND THEN RETURN 'League not found'; END IF;
  IF COALESCE(v_league.settings->>'enableTrades', 'true') = 'false' THEN
    RETURN 'Trades are disabled for this league';
  END IF;
  IF COALESCE(v_league.settings->>'rosterLocked', 'false') = 'true' AND NOT p_commissioner THEN
    RETURN 'Rosters are currently locked by the commissioner';
  END IF;
  IF p_commissioner AND COALESCE(v_league.settings->>'adminOverrideTradeDeadline', 'false') = 'true' THEN
    RETURN NULL;
  END IF;
  IF public.trade_deadline_passed(v_league.settings, v_league.current_week) THEN
    RETURN format('The trade deadline (week %s) has passed', v_league.settings->>'tradeDeadlineWeek');
  END IF;
  IF COALESCE(v_league.settings->>'weeklyTradeDeadline', 'true') <> 'false' THEN
    v_zone := public.league_time_zone(v_league.settings, v_league.draft_settings);
    IF EXTRACT(DOW FROM p_now AT TIME ZONE v_zone) = 0 THEN
      RETURN format('Trades are locked on Sunday, match day (%s). They reopen on Monday.', replace(v_zone, '_', ' '));
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- Offers, counter-offers and competing offers are all client inserts. AFTER, so that the
-- trades_insert policy has refused strangers before a message names a roster or points.
CREATE OR REPLACE FUNCTION public.trades_check_open()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller TEXT := public.clerk_user_id();
  v_reason TEXT;
BEGIN
  IF COALESCE(cardinality(NEW.team_a_gives), 0) = 0 OR COALESCE(cardinality(NEW.team_b_gives), 0) = 0 THEN
    RAISE EXCEPTION 'Each team must give at least one Pokemon';
  END IF;
  IF v_caller IS NOT NULL THEN -- not a server script
    v_reason := public.trade_closed_reason(NEW.league_id, public.is_league_commissioner(NEW.league_id, v_caller));
    IF v_reason IS NOT NULL THEN RAISE EXCEPTION '%', v_reason; END IF;
    PERFORM public.check_trade_internal(NEW.league_id, NEW.team_a_id, NEW.team_b_id, NEW.team_a_gives::text[], NEW.team_b_gives::text[]);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trades_check_open ON public.trades;
CREATE TRIGGER trades_check_open AFTER INSERT ON public.trades
  FOR EACH ROW EXECUTE FUNCTION public.trades_check_open();

-- The tier a drafted Pokemon fills: the one recorded with the pick, else the one its
-- cost falls in (as in resolve_draft_pick_rule). cap NULL = no limit.
CREATE OR REPLACE FUNCTION public.draft_tier_of(p_settings jsonb, p_cost integer, p_tier_name text DEFAULT NULL)
RETURNS TABLE (name text, cap integer)
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT upper(trim(t->>'name')), (t->>'slotsPerTeam')::integer
    FROM jsonb_array_elements(COALESCE(p_settings #> '{tierConfig,tiers}', '[]'::jsonb)) t
   WHERE p_settings->>'scoringSystem' = 'tiered'
     AND (upper(trim(t->>'name')) = upper(trim(p_tier_name)) OR p_cost >= COALESCE((t->>'minCost')::integer, 0))
   ORDER BY COALESCE(upper(trim(t->>'name')) = upper(trim(p_tier_name)), false) DESC, COALESCE((t->>'minCost')::integer, 0) DESC
   LIMIT 1;
$$;

-- respond_to_trade: 037 body; the checks and completing at once are new. Signature unchanged.
CREATE OR REPLACE FUNCTION public.respond_to_trade(p_trade_id uuid, p_response text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller TEXT;
  v_trade RECORD;
  v_settings JSONB;
  v_commissioner BOOLEAN;
  v_responder_team UUID;
  v_reason TEXT;
  v_veto_ends TIMESTAMPTZ;
BEGIN
  v_caller := public.clerk_user_id();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_response NOT IN ('accepted', 'rejected', 'countered') THEN
    RAISE EXCEPTION 'Invalid response %', p_response;
  END IF;

  SELECT * INTO v_trade FROM trades WHERE id = p_trade_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;
  IF v_trade.status <> 'proposed' THEN
    RAISE EXCEPTION 'Trade is no longer open for a response (current: %)', v_trade.status;
  END IF;

  SELECT settings INTO v_settings FROM leagues WHERE id = v_trade.league_id;
  v_commissioner := public.is_league_commissioner(v_trade.league_id, v_caller);

  -- The responding team: owned by the caller, in the trade, NOT the proposer
  SELECT t.id INTO v_responder_team
    FROM teams t
   WHERE t.id IN (v_trade.team_a_id, v_trade.team_b_id)
     AND t.id::text IS DISTINCT FROM v_trade.proposed_by
     AND t.owner_id = v_caller
   LIMIT 1;

  IF v_responder_team IS NULL AND NOT v_commissioner THEN
    RAISE EXCEPTION 'Only the receiving team owner or the commissioner can respond to this trade'
      USING ERRCODE = '42501';
  END IF;

  -- Accepting is the decision, so the league's trade rules apply here and not only when
  -- the trade completes. A counter is a new offer: refuse it before the original closes.
  IF p_response <> 'rejected' THEN
    v_reason := public.trade_closed_reason(v_trade.league_id, v_commissioner);
    IF v_reason IS NOT NULL THEN RAISE EXCEPTION '%', v_reason; END IF;
  END IF;

  -- The review this trade gets, fixed now: a later settings change does not touch it.
  IF p_response = 'accepted' THEN
    v_veto_ends := CASE WHEN COALESCE(v_settings->>'requireCommissionerApproval', 'false') = 'true' THEN 'infinity'::timestamptz
                        ELSE NOW() + make_interval(hours => public.trade_veto_hours(v_settings)) END;
  END IF;

  UPDATE trades
     SET status = p_response,
         veto_ends_at = v_veto_ends,
         responded_at = NOW(),
         responded_by = v_responder_team,   -- NULL when the commissioner responds
         updated_at = NOW()
   WHERE id = p_trade_id;

  -- Nothing to wait for: complete it now, or fail and leave the offer open.
  IF v_veto_ends <= NOW() THEN
    PERFORM public.apply_trade_internal(p_trade_id);
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- counter_trade: closes the offer as countered and sends the new one, both or neither.
-- Runs with the caller's rights: respond_to_trade checks who may answer, and the
-- trades_insert policy and trades_check_open check the new offer like any other.
-- The answering team gives p_gives and gets p_wants.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.counter_trade(
  p_trade_id uuid, p_gives text[], p_wants text[], p_week_number integer, p_notes text DEFAULT NULL
)
RETURNS public.trades
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old  public.trades;
  v_new  public.trades;
  v_from UUID;
BEGIN
  PERFORM public.respond_to_trade(p_trade_id, 'countered');
  SELECT * INTO v_old FROM trades WHERE id = p_trade_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;
  v_from := CASE WHEN v_old.proposed_by = v_old.team_a_id::text THEN v_old.team_b_id ELSE v_old.team_a_id END;

  INSERT INTO trades (league_id, team_a_id, team_b_id, team_a_gives, team_b_gives, proposed_by,
                      week_number, status, notes, counter_to_id)
  VALUES (v_old.league_id, v_from, CASE WHEN v_from = v_old.team_a_id THEN v_old.team_b_id ELSE v_old.team_a_id END,
          p_gives, p_wants, v_from::text, p_week_number, 'proposed', p_notes, p_trade_id)
  RETURNING * INTO v_new;
  RETURN v_new;
END;
$$;

-- ---------------------------------------------------------------------------
-- check_trade_internal: whether a trade fits both teams as they are now. Changes nothing.
-- trades_check_open asks it for every new offer and counter, apply_trade_internal again
-- when the trade completes. Returns the points team A gains; NULL = a tiered draft, no points.
-- SQLSTATE TR001 = the trade does not fit; anything else is unexpected.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_trade_internal(
  p_league_id uuid, p_team_a uuid, p_team_b uuid, p_a_gives text[], p_b_gives text[]
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_settings JSONB;
  v_side     RECORD;
  v_max      INTEGER;
  v_min      INTEGER;
  v_a_cost   INTEGER;
  v_b_cost   INTEGER;
  v_a_count  INTEGER;
  v_b_count  INTEGER;
  v_before   INTEGER;
  v_after    INTEGER;
  v_budget   INTEGER;
  v_tier     RECORD;
  v_cap      TEXT;
BEGIN
  -- No pick moves to another draft or conference.
  IF p_team_a = p_team_b
     OR NOT public.is_league_team(p_league_id, p_team_a)
     OR NOT public.is_league_team(p_league_id, p_team_b) THEN
    RAISE EXCEPTION 'Both teams must belong to this league' USING ERRCODE = 'TR001';
  END IF;

  SELECT COALESCE(d.settings, '{}'::jsonb) INTO v_settings
    FROM leagues l JOIN drafts d ON d.id = l.draft_id WHERE l.id = p_league_id;
  v_max := COALESCE(NULLIF((v_settings->>'maxPokemonPerTeam')::integer, 0),
                    NULLIF((v_settings->>'pokemonPerTeam')::integer, 0), 6);
  v_min := LEAST(6, v_max);

  SELECT COUNT(*), COALESCE(SUM(cost), 0) INTO v_a_count, v_a_cost FROM picks
   WHERE team_id = p_team_a AND id::text = ANY (p_a_gives);
  SELECT COUNT(*), COALESCE(SUM(cost), 0) INTO v_b_count, v_b_cost FROM picks
   WHERE team_id = p_team_b AND id::text = ANY (p_b_gives);
  IF v_a_count IS DISTINCT FROM cardinality(p_a_gives)
     OR v_b_count IS DISTINCT FROM cardinality(p_b_gives) THEN
    RAISE EXCEPTION 'A Pokemon in this trade is no longer on the team giving it' USING ERRCODE = 'TR001';
  END IF;
  -- Two empty lists match above.
  IF v_a_count = 0 OR v_b_count = 0 THEN
    RAISE EXCEPTION 'Each team must give at least one Pokemon' USING ERRCODE = 'TR001';
  END IF;

  FOR v_side IN
    SELECT t.id, t.name, COALESCE(t.budget_remaining, 0) AS budget, s.given, s.received, s.points
      FROM (VALUES (p_team_a, v_a_count, v_b_count, v_a_cost - v_b_cost),
                   (p_team_b, v_b_count, v_a_count, v_b_cost - v_a_cost)) AS s(team_id, given, received, points)
      JOIN teams t ON t.id = s.team_id
  LOOP
    SELECT COUNT(*) INTO v_before FROM picks WHERE team_id = v_side.id;
    v_after := v_before - v_side.given + v_side.received;
    IF v_after > v_max AND v_after > v_before THEN
      RAISE EXCEPTION '% would have % Pokemon (limit %)', v_side.name, v_after, v_max USING ERRCODE = 'TR001';
    END IF;
    IF v_after < v_min AND v_after < v_before THEN
      RAISE EXCEPTION '% would have % Pokemon (minimum %)', v_side.name, v_after, v_min USING ERRCODE = 'TR001';
    END IF;
    SELECT public.roster_price_cap_error(v_settings,
             array_agg(p.cost) FILTER (WHERE p.team_id = v_side.id),
             -- Theirs after the trade: kept, or given by the other team.
             array_agg(p.cost) FILTER (WHERE (p.team_id = v_side.id)
               <> (p.id::text = ANY (p_a_gives || p_b_gives))))
      INTO v_cap FROM picks p WHERE p.team_id IN (p_team_a, p_team_b);
    IF v_cap IS NOT NULL THEN
      RAISE EXCEPTION '% would have %', v_side.name, v_cap USING ERRCODE = 'TR001';
    END IF;
    IF COALESCE(v_settings->>'scoringSystem', '') = 'tiered' THEN
      SELECT x.name, x.cap, x.after INTO v_tier FROM (
        SELECT tier.name, tier.cap,
               COUNT(*) FILTER (WHERE p.team_id = v_side.id) AS before,
               -- Theirs after the trade: kept, or given by the other team.
               COUNT(*) FILTER (WHERE (p.team_id = v_side.id)
                 <> (p.id::text = ANY (p_a_gives || p_b_gives))) AS after
          FROM picks p CROSS JOIN LATERAL public.draft_tier_of(v_settings, p.cost, p.tier_name) tier
         WHERE p.team_id IN (p_team_a, p_team_b)
         GROUP BY tier.name, tier.cap
      ) x WHERE x.after > x.cap AND x.after > x.before ORDER BY x.name LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION '% would have % Pokemon in tier % (limit %)', v_side.name, v_tier.after, v_tier.name, v_tier.cap USING ERRCODE = 'TR001';
      END IF;
    ELSE
      v_budget := v_side.budget + v_side.points;
      IF v_budget < 0 AND v_side.points < 0 THEN
        RAISE EXCEPTION '% would be % points over budget', v_side.name, -v_budget USING ERRCODE = 'TR001';
      END IF;
    END IF;
  END LOOP;

  RETURN CASE WHEN COALESCE(v_settings->>'scoringSystem', '') = 'tiered' THEN NULL ELSE v_a_cost - v_b_cost END;
END;
$$;

-- ---------------------------------------------------------------------------
-- apply_trade_internal: checks both sides, swaps the picks and the points.
-- The caller has locked the trade row and checked who may do this.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_trade_internal(p_trade_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_trade  RECORD;
  v_points INTEGER;
BEGIN
  SELECT * INTO v_trade FROM trades WHERE id = p_trade_id;
  -- Both teams, in id order, so two trades between the same teams cannot deadlock.
  PERFORM 1 FROM teams WHERE id IN (v_trade.team_a_id, v_trade.team_b_id) ORDER BY id FOR UPDATE;
  v_points := public.check_trade_internal(v_trade.league_id, v_trade.team_a_id, v_trade.team_b_id,
                                          v_trade.team_a_gives::text[], v_trade.team_b_gives::text[]);
  IF v_points IS NOT NULL THEN
    UPDATE teams
       SET budget_remaining = COALESCE(budget_remaining, 0) + CASE WHEN id = v_trade.team_a_id THEN v_points ELSE -v_points END
     WHERE id IN (v_trade.team_a_id, v_trade.team_b_id);
  END IF;

  UPDATE picks
     SET team_id = CASE WHEN team_id = v_trade.team_a_id THEN v_trade.team_b_id ELSE v_trade.team_a_id END
   WHERE (team_id = v_trade.team_a_id AND id::text = ANY (v_trade.team_a_gives::text[]))
      OR (team_id = v_trade.team_b_id AND id::text = ANY (v_trade.team_b_gives::text[]));

  UPDATE trades SET status = 'completed', completed_at = NOW(), updated_at = NOW() WHERE id = p_trade_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- execute_trade: completes a trade whose window ended. Open tabs call this on their
-- own, so it asks what system_settle_due_trades asks, whoever calls: a commissioner who
-- wants to go past the lock, the review or the deadline uses approve_trade.
-- 037 body; the swap moved to apply_trade_internal. Signature unchanged.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.execute_trade(trade_uuid uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller       TEXT;
  v_trade        RECORD;
  v_team_a       RECORD;
  v_team_b       RECORD;
  v_league       RECORD;
BEGIN
  v_caller := public.clerk_user_id();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_trade FROM trades WHERE id = trade_uuid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trade not found';
  END IF;
  IF v_trade.status != 'accepted' THEN
    RAISE EXCEPTION 'Trade must be accepted before execution (current: %)', v_trade.status;
  END IF;

  SELECT owner_id INTO v_team_a FROM teams WHERE id = v_trade.team_a_id;
  SELECT owner_id INTO v_team_b FROM teams WHERE id = v_trade.team_b_id;
  SELECT current_week, settings INTO v_league FROM leagues WHERE id = v_trade.league_id;

  IF v_caller IS DISTINCT FROM v_team_a.owner_id
     AND v_caller IS DISTINCT FROM v_team_b.owner_id
     AND NOT public.is_league_commissioner(v_trade.league_id, v_caller) THEN
    RAISE EXCEPTION 'Only a team owner or the commissioner can execute this trade'
      USING ERRCODE = '42501';
  END IF;

  -- After an explicit approval only a roster lock or trades being off still hold it.
  IF v_trade.commissioner_approved IS NOT TRUE THEN
    -- Consent (see 037): respond_to_trade recorded it, or another team than the proposer answered.
    IF v_trade.veto_ends_at IS NULL
       AND (v_trade.responded_by IS NULL OR v_trade.responded_by::text IS NOT DISTINCT FROM v_trade.proposed_by) THEN
      RAISE EXCEPTION 'This trade has not been accepted by the receiving team. The commissioner can approve it.'
        USING ERRCODE = '42501';
    END IF;
    IF v_trade.commissioner_approved IS FALSE
       OR v_trade.veto_ends_at = 'infinity'
       OR (v_trade.veto_ends_at IS NULL AND COALESCE(v_league.settings->>'requireCommissionerApproval', 'false') = 'true') THEN
      RAISE EXCEPTION 'This trade needs commissioner approval before it can be executed'
        USING ERRCODE = '42501';
    END IF;
    IF COALESCE(v_trade.veto_ends_at, COALESCE(v_trade.responded_at, v_trade.updated_at)
       + make_interval(hours => public.trade_veto_hours(v_league.settings))) > NOW() THEN
      RAISE EXCEPTION 'This trade is still in its veto window' USING ERRCODE = '42501';
    END IF;
    IF v_trade.veto_ends_at IS NULL AND public.trade_deadline_passed(v_league.settings, v_league.current_week) THEN
      RAISE EXCEPTION 'The trade deadline (week %) has passed', v_league.settings->>'tradeDeadlineWeek';
    END IF;
  END IF;

  IF COALESCE(v_league.settings->>'enableTrades', 'true') = 'false' THEN
    RAISE EXCEPTION 'Trades are disabled for this league';
  END IF;
  IF COALESCE(v_league.settings->>'rosterLocked', 'false') = 'true' THEN
    RAISE EXCEPTION 'Rosters are currently locked by the commissioner';
  END IF;

  PERFORM public.apply_trade_internal(trade_uuid);
END;
$$;

-- cancel_trade: 037 body, commissioner test shared. Signature unchanged.
CREATE OR REPLACE FUNCTION public.cancel_trade(p_trade_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller TEXT := public.clerk_user_id();
  v_trade RECORD;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_trade FROM trades WHERE id = p_trade_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;
  IF v_trade.status <> 'proposed' THEN
    RAISE EXCEPTION 'Only an open proposal can be cancelled (current: %)', v_trade.status;
  END IF;

  IF v_caller IS DISTINCT FROM (SELECT owner_id FROM teams WHERE id::text = v_trade.proposed_by)
     AND NOT public.is_league_commissioner(v_trade.league_id, v_caller) THEN
    RAISE EXCEPTION 'Only the proposing team owner or the commissioner can cancel this trade'
      USING ERRCODE = '42501';
  END IF;

  UPDATE trades SET status = 'cancelled', updated_at = NOW() WHERE id = p_trade_id;
END;
$$;

-- approve_trade: 20260824120000 body; approving now completes the trade in the same
-- transaction, so it is never approved and left undone. A veto is refused once the trade is
-- due (trade_is_due), also while a roster lock keeps the cron from completing it. Signature unchanged.
CREATE OR REPLACE FUNCTION public.approve_trade(p_trade_id uuid, p_approved boolean, p_notes text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller TEXT := public.clerk_user_id();
  v_trade public.trades;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_trade FROM trades WHERE id = p_trade_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Trade not found'; END IF;
  IF NOT public.is_league_commissioner(v_trade.league_id, v_caller) THEN
    RAISE EXCEPTION 'Only the league commissioner can approve trades' USING ERRCODE = '42501';
  END IF;

  IF p_approved THEN
    -- A rejected or cancelled trade must not be resurrected by approval
    IF v_trade.status <> 'accepted' THEN
      RAISE EXCEPTION 'Trade is not in an approvable state (current: %)', v_trade.status;
    END IF;
    IF (SELECT settings->>'enableTrades' FROM leagues WHERE id = v_trade.league_id) = 'false' THEN
      RAISE EXCEPTION 'Trades are disabled for this league';
    END IF;
  ELSIF v_trade.status NOT IN ('proposed', 'accepted') THEN
    RAISE EXCEPTION 'Trade is not vetoable (current: %)', v_trade.status;
  ELSIF (SELECT public.trade_is_due(v_trade, l.settings, l.current_week) FROM leagues l WHERE l.id = v_trade.league_id) THEN
    RAISE EXCEPTION 'The veto window for this trade has ended. It can no longer be vetoed.';
  END IF;

  UPDATE trades
     SET commissioner_approved = COALESCE(p_approved, false),
         commissioner_id = v_caller,
         commissioner_notes = p_notes,
         status = CASE WHEN p_approved THEN status ELSE 'rejected' END,
         responded_at = NOW(),
         updated_at = NOW()
   WHERE id = p_trade_id;
  IF p_approved THEN PERFORM public.apply_trade_internal(p_trade_id); END IF;
END;
$$;

-- 037 policies, commissioner test shared.
DROP POLICY IF EXISTS trades_insert ON public.trades;
CREATE POLICY trades_insert ON public.trades
  FOR INSERT TO authenticated
  WITH CHECK (
    status = 'proposed'
    AND proposed_by IN (team_a_id::text, team_b_id::text)
    AND veto_ends_at IS NULL
    AND responded_by IS NULL AND responded_at IS NULL AND completed_at IS NULL
    AND commissioner_approved IS NULL AND commissioner_id IS NULL AND commissioner_notes IS NULL
    AND (
      EXISTS (SELECT 1 FROM public.teams t
              WHERE t.id::text = proposed_by AND t.owner_id = public.clerk_user_id())
      OR public.is_league_commissioner(league_id, public.clerk_user_id())
    )
    AND team_a_id <> team_b_id
    AND public.is_league_team(league_id, team_a_id)
    AND public.is_league_team(league_id, team_b_id)
  );

-- Same rule as cancel_trade. An accepted trade is under review and a finished one is
-- history: nobody deletes those (the 20260510184131 policy looked at no status).
DROP POLICY IF EXISTS trades_delete_proposer_or_commish ON public.trades;
CREATE POLICY trades_delete_proposer_or_commish ON public.trades
  FOR DELETE TO authenticated
  USING (
    status = 'proposed'
    AND (
      EXISTS (SELECT 1 FROM public.teams t
              WHERE t.id::text = proposed_by AND t.owner_id = public.clerk_user_id())
      OR public.is_league_commissioner(league_id, public.clerk_user_id())
    )
  );

DROP POLICY IF EXISTS trade_approvals_insert ON public.trade_approvals;
CREATE POLICY trade_approvals_insert ON public.trade_approvals
  FOR INSERT TO authenticated
  WITH CHECK (
    approver_user_id = public.clerk_user_id()
    AND EXISTS (SELECT 1 FROM public.trades t
                 WHERE t.id = trade_id AND public.is_league_commissioner(t.league_id, public.clerk_user_id()))
  );

-- ---------------------------------------------------------------------------
-- system_settle_due_trades: cron. Completes accepted trades that wait for nothing:
-- the window ended without a veto, the commissioner approved, or it was
-- accepted before 066 in a league with no review. After the deadline only trades that respond_to_trade
-- let through count; any other (accepted before 066) waits for the commissioner.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.system_settle_due_trades()
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_trade RECORD;
  v_done  UUID[] := '{}';
BEGIN
  FOR v_trade IN
    SELECT t.id FROM trades t
      JOIN leagues l ON l.id = t.league_id
     WHERE t.status = 'accepted'
       AND public.trade_is_due(t, l.settings, l.current_week)
       AND COALESCE(l.settings->>'enableTrades', 'true') <> 'false'
       AND COALESCE(l.settings->>'rosterLocked', 'false') <> 'true'
     ORDER BY t.responded_at, t.id
     LIMIT 50
     FOR UPDATE OF t SKIP LOCKED
  LOOP
    BEGIN
      PERFORM public.apply_trade_internal(v_trade.id);
      v_done := v_done || v_trade.id;
    EXCEPTION
      WHEN SQLSTATE 'TR001' THEN
        UPDATE trades SET status = 'cancelled', commissioner_notes = 'Not completed: ' || SQLERRM, updated_at = NOW()
         WHERE id = v_trade.id;
      WHEN OTHERS THEN
        -- One broken trade must not stop the rest; it stays accepted for the next run.
        RAISE WARNING 'trade % not settled: %', v_trade.id, SQLERRM;
    END;
  END LOOP;
  RETURN v_done;
END;
$$;

-- ---------------------------------------------------------------------------
-- apply_waiver_claim_internal: process_waiver_claim's checks and roster swap.
-- p_claim_id = a waiting claim to complete; NULL inserts a completed one.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_waiver_claim_internal(
  p_league_id uuid, p_team_id uuid, p_pokemon_id text, p_pokemon_name text,
  p_drop_pick_id uuid, p_claim_id uuid, p_claimed_at timestamptz, p_priority integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_team RECORD;
  v_league RECORD;
  v_draft RECORD;
  v_drop RECORD;
  v_rule RECORD;
  v_settings JSONB;
  v_max_claims INTEGER;
  v_used_claims INTEGER;
  v_cost INTEGER;
  v_net_cost INTEGER;
  v_next_order INTEGER;
  v_claim_id UUID := p_claim_id;
  v_deadline TIMESTAMPTZ;
  v_tiered BOOLEAN;
  v_name TEXT;
  v_taken INTEGER;
  v_before INTEGER[];
  v_cap TEXT;
BEGIN
  -- The draft first, as the pick functions do: claims of one draft take turns, so each
  -- reads the pick_order the one before it wrote.
  PERFORM 1 FROM drafts WHERE id = (SELECT draft_id FROM teams WHERE id = p_team_id) FOR UPDATE;
  SELECT * INTO v_team FROM teams WHERE id = p_team_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;

  SELECT * INTO v_league FROM leagues WHERE id = p_league_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'League not found'; END IF;
  IF NOT public.is_league_team(p_league_id, p_team_id) THEN
    RAISE EXCEPTION 'Team does not belong to this league';
  END IF;

  v_settings := COALESCE(v_league.settings, '{}'::jsonb);
  IF COALESCE((v_settings->>'enableWaivers')::boolean, true) = false THEN
    RAISE EXCEPTION 'Free agent claims are disabled for this league';
  END IF;

  IF COALESCE((v_settings->>'rosterLocked')::boolean, false) THEN
    RAISE EXCEPTION 'Rosters are currently locked by the commissioner';
  END IF;

  -- Commissioner-set deadline (ISO string; tolerate bad legacy values)
  BEGIN
    v_deadline := NULLIF(v_settings->>'waiverDeadline', '')::timestamptz;
  EXCEPTION WHEN others THEN
    v_deadline := NULL;
  END;
  IF v_deadline IS NOT NULL AND p_claimed_at > v_deadline THEN
    RAISE EXCEPTION 'The free agency deadline has passed';
  END IF;

  IF COALESCE((v_settings->>'allowInSeasonWaivers')::boolean, false) = false
     AND EXISTS (
       SELECT 1 FROM matches
        WHERE league_id = p_league_id AND status IN ('completed', 'in_progress')
     ) THEN
    RAISE EXCEPTION 'Free agent claims are locked once the first match has been played';
  END IF;

  v_max_claims := COALESCE(
    (v_settings->>'freeAgentPicksAllowed')::integer,
    (v_settings->>'maxWaiverClaimsPerSeason')::integer,
    3
  );
  SELECT COUNT(*) INTO v_used_claims FROM waiver_claims
   WHERE league_id = p_league_id AND team_id = p_team_id
     AND status IN ('completed', 'approved');
  IF v_used_claims >= v_max_claims THEN
    RAISE EXCEPTION 'Free agent pick limit reached (% allowed)', v_max_claims;
  END IF;

  SELECT * INTO v_drop FROM picks WHERE id = p_drop_pick_id AND team_id = p_team_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dropped Pokemon is not on your roster';
  END IF;

  -- Swapping a Pokemon for itself would pay back an auction price above its list price.
  IF v_drop.pokemon_id = p_pokemon_id THEN
    RAISE EXCEPTION 'You cannot claim the Pokemon you are dropping';
  END IF;
  IF EXISTS (SELECT 1 FROM picks WHERE draft_id = v_team.draft_id AND pokemon_id = p_pokemon_id) THEN
    RAISE EXCEPTION 'Pokemon is already on a roster in this draft';
  END IF;

  SELECT settings, custom_format_id INTO v_draft FROM drafts WHERE id = v_team.draft_id;
  v_tiered := COALESCE(v_draft.settings->>'scoringSystem', '') = 'tiered';

  -- The draft's own price only. 0 fills the submitted-cost argument, which never sets a price.
  SELECT * INTO v_rule FROM public.resolve_draft_pick_rule(v_team.draft_id, p_pokemon_id, p_pokemon_name, 0);
  -- The roster keeps the catalogue's name (pickNameFromSlug).
  v_name := COALESCE((SELECT initcap(name) FROM pokemon_catalogue WHERE id = p_pokemon_id), p_pokemon_name);
  v_cost := v_rule.source_cost;
  IF v_cost IS NULL THEN
    IF v_draft.custom_format_id IS NULL AND NOT EXISTS (SELECT 1 FROM pokemon_tiers WHERE draft_id = v_team.draft_id) THEN
      RAISE EXCEPTION 'This draft has no saved Pokemon prices, so free agents cannot be claimed';
    END IF;
    RAISE EXCEPTION 'Pokemon is not in this draft pool';
  END IF;

  IF v_tiered THEN
    SELECT COUNT(*) INTO v_taken FROM picks p CROSS JOIN LATERAL public.draft_tier_of(v_draft.settings, p.cost, p.tier_name) t
     WHERE p.team_id = p_team_id AND p.id <> p_drop_pick_id AND t.name = v_rule.tier_name;
    -- A like-for-like swap is always fine, also in a tier that is already over.
    IF v_taken >= v_rule.tier_cap AND v_rule.tier_name IS DISTINCT FROM
       (SELECT t.name FROM public.draft_tier_of(v_draft.settings, v_drop.cost, v_drop.tier_name) t) THEN
      RAISE EXCEPTION 'Tier % is full (%/%). Drop a Pokemon from that tier.', v_rule.tier_name, v_taken, v_rule.tier_cap;
    END IF;
  END IF;

  v_before := ARRAY(SELECT cost FROM picks WHERE team_id = p_team_id);
  v_cap := public.roster_price_cap_error(v_draft.settings, v_before,
    ARRAY(SELECT cost FROM picks WHERE team_id = p_team_id AND id <> p_drop_pick_id) || v_cost);
  IF v_cap IS NOT NULL THEN
    RAISE EXCEPTION 'Price cap: % would have %', v_team.name, v_cap;
  END IF;

  v_net_cost := CASE WHEN v_tiered THEN 0 ELSE v_cost - COALESCE(v_drop.cost, 0) END;
  IF v_net_cost > 0 AND COALESCE(v_team.budget_remaining, 0) < v_net_cost THEN
    RAISE EXCEPTION 'Insufficient budget: need % extra points', v_net_cost;
  END IF;

  IF v_claim_id IS NULL THEN
    INSERT INTO waiver_claims (league_id, team_id, claimed_pokemon_id, claimed_pokemon_name,
                               dropped_pick_id, status, claimed_at, processed_at, notes)
    VALUES (p_league_id, p_team_id, p_pokemon_id, v_name,
            p_drop_pick_id, 'completed', NOW(), NOW(),
            'Dropped ' || v_drop.pokemon_name)
    RETURNING id INTO v_claim_id;
  ELSE
    UPDATE waiver_claims
       SET status = 'completed', processed_at = NOW(), waiver_priority = p_priority, claimed_pokemon_name = v_name,
           notes = 'Dropped ' || v_drop.pokemon_name
     WHERE id = v_claim_id;
  END IF;

  DELETE FROM picks WHERE id = p_drop_pick_id;

  SELECT COALESCE(MAX(pick_order), 0) + 1 INTO v_next_order
    FROM picks WHERE draft_id = v_team.draft_id;

  -- unique (draft_id, pokemon_id) makes concurrent claims of the same mon
  -- fail here and roll the whole claim back
  INSERT INTO picks (draft_id, team_id, pokemon_id, pokemon_name, cost, tier_name, pick_order, round)
  VALUES (v_team.draft_id, p_team_id, p_pokemon_id, v_name, v_cost, v_rule.tier_name, v_next_order, 0);

  UPDATE teams
     SET budget_remaining = COALESCE(budget_remaining, 0) - v_net_cost
   WHERE id = p_team_id;

  RETURN v_claim_id;
END;
$$;

-- process_waiver_claim: first come, first served leagues. Signature unchanged;
-- p_pokemon_cost is ignored (clients still send it).
CREATE OR REPLACE FUNCTION public.process_waiver_claim(
  p_league_id uuid, p_team_id uuid, p_pokemon_id text, p_pokemon_name text,
  p_pokemon_cost integer, p_drop_pick_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller TEXT;
  v_owner  TEXT;
BEGIN
  v_caller := public.clerk_user_id();
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  SELECT owner_id INTO v_owner FROM teams WHERE id = p_team_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found'; END IF;
  IF v_owner IS DISTINCT FROM v_caller THEN
    RAISE EXCEPTION 'Only the team owner can claim free agents' USING ERRCODE = '42501';
  END IF;
  IF (SELECT settings->>'waiverPriority' FROM leagues WHERE id = p_league_id) = 'inverse_standings' THEN
    RAISE EXCEPTION 'This league processes claims once a week. Queue the claim instead.';
  END IF;
  RETURN public.apply_waiver_claim_internal(p_league_id, p_team_id, p_pokemon_id, p_pokemon_name,
                                            p_drop_pick_id, NULL, NOW(), NULL);
END;
$$;

-- Clients insert waiting claims themselves, so the time must be the server's: a
-- backdated claim would count for a run that already happened.
CREATE OR REPLACE FUNCTION public.waiver_claims_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.created_at := NOW();
  NEW.claimed_at := NOW();
  NEW.status := COALESCE(NEW.status, 'pending');
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS waiver_claims_stamp ON public.waiver_claims;
CREATE TRIGGER waiver_claims_stamp BEFORE INSERT ON public.waiver_claims
  FOR EACH ROW EXECUTE FUNCTION public.waiver_claims_stamp();

-- Limits on waiting claims (MAX_PENDING_CLAIMS in src/lib/waiver-rules.ts). AFTER, so the
-- insert policy has already refused other people's teams and no error tells them about a
-- private claim. The team row lock makes simultaneous claims take turns; FOR NO KEY UPDATE,
-- because each insert already holds the foreign key's KEY SHARE lock on that row.
CREATE OR REPLACE FUNCTION public.waiver_claims_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_waiting INTEGER;
  v_same    INTEGER;
BEGIN
  PERFORM 1 FROM teams WHERE id = NEW.team_id FOR NO KEY UPDATE;
  SELECT COUNT(*), COUNT(*) FILTER (WHERE claimed_pokemon_id = NEW.claimed_pokemon_id) INTO v_waiting, v_same
    FROM waiver_claims WHERE league_id = NEW.league_id AND team_id = NEW.team_id AND status = 'pending';
  IF v_same > 1 THEN RAISE EXCEPTION 'You already have a claim on this Pokémon'; END IF;
  IF v_waiting > 10 THEN RAISE EXCEPTION 'You can have 10 claims waiting. Cancel one first.'; END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS waiver_claims_limit ON public.waiver_claims;
CREATE TRIGGER waiver_claims_limit AFTER INSERT ON public.waiver_claims
  FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION public.waiver_claims_limit();

-- Queueing is for leagues that process claims weekly, while claims are on. (An
-- immediate claim is inserted by process_waiver_claim, which checks the same.)
DROP POLICY IF EXISTS waiver_claims_insert_owner ON public.waiver_claims;
CREATE POLICY waiver_claims_insert_owner ON public.waiver_claims
  FOR INSERT TO authenticated
  WITH CHECK (
    COALESCE(status, 'pending') = 'pending'
    AND processed_at IS NULL
    AND public.is_league_team(waiver_claims.league_id, waiver_claims.team_id)
    AND EXISTS (SELECT 1 FROM public.teams t JOIN public.leagues l ON l.draft_id = t.draft_id
                 WHERE t.id = waiver_claims.team_id AND t.owner_id = public.clerk_user_id()
                   AND l.id = waiver_claims.league_id
                   AND l.settings->>'waiverPriority' = 'inverse_standings'
                   AND COALESCE(l.settings->>'enableWaivers', 'true') <> 'false'
                   AND COALESCE(l.settings->>'rosterLocked', 'false') <> 'true')
  );

-- Pending claims are private until the run; processed ones stay league-readable.
DROP POLICY IF EXISTS waiver_claims_select_in_league ON public.waiver_claims;
CREATE POLICY waiver_claims_select_in_league ON public.waiver_claims
  FOR SELECT USING (
    EXISTS (SELECT 1 FROM public.teams t
             WHERE t.id = waiver_claims.team_id AND t.owner_id = public.clerk_user_id())
    OR public.is_league_commissioner(waiver_claims.league_id, public.clerk_user_id())
    OR (waiver_claims.status <> 'pending'
        AND EXISTS (SELECT 1 FROM public.teams t JOIN public.teams mine ON mine.draft_id = t.draft_id
                     WHERE t.id = waiver_claims.team_id AND mine.owner_id = public.clerk_user_id()))
  );

-- Owners may withdraw a waiting claim, never erase one that used up a pick.
DROP POLICY IF EXISTS waiver_claims_delete_owner ON public.waiver_claims;
CREATE POLICY waiver_claims_delete_owner ON public.waiver_claims
  FOR DELETE USING (
    status = 'pending'
    AND EXISTS (SELECT 1 FROM public.teams t
                 WHERE t.id = waiver_claims.team_id AND t.owner_id = public.clerk_user_id())
  );

-- ---------------------------------------------------------------------------
-- system_waiver_leagues: cron. One row per weekly league with claims waiting, in
-- id order; pass the last id back for the next page.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.system_waiver_leagues(p_after uuid DEFAULT NULL, p_limit integer DEFAULT 200)
RETURNS TABLE (league_id uuid, draft_id uuid, oldest_claim timestamptz, settings jsonb, draft_settings jsonb)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT l.id, l.draft_id, c.oldest, l.settings, d.settings
    FROM (SELECT w.league_id, MIN(w.created_at) AS oldest FROM waiver_claims w
           WHERE w.status = 'pending' GROUP BY w.league_id) c
    JOIN leagues l ON l.id = c.league_id
    LEFT JOIN drafts d ON d.id = l.draft_id
   WHERE (p_after IS NULL OR l.id > p_after)
     AND l.settings->>'waiverPriority' = 'inverse_standings'
     AND COALESCE(l.settings->>'enableWaivers', 'true') <> 'false'
     AND COALESCE(l.settings->>'rosterLocked', 'false') <> 'true'
   ORDER BY l.id
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500);
$$;

-- The settings page offers veto windows and weekly waivers only when this answers.
CREATE OR REPLACE FUNCTION public.league_moves_ready()
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$ SELECT true; $$;

-- ---------------------------------------------------------------------------
-- waiver_priority_order: the league's standings order, reversed. The run and the
-- Free agents page both read it, so they cannot disagree. Runs with the caller's
-- rights: a coach needs the same rows for the standings page.
--   default: points, KO difference, wins (recalculate_league_standings)
--   settings.standingsTiebreak = 'record_game_diff_h2h': win %, wins, fewer losses,
--     game difference, head-to-head among the tied, KO difference (rankStandings()
--     in src/lib/league-standings.ts; keep the two in step)
-- Teams level on all of that, reversed too: by name, Z to A, in the record order (the table
-- lists them A to Z); in the default order by the rank the table shows (it breaks such ties
-- once, at the last recalculation), then by name. compareTeams() in league-standings.ts
-- compares names the same way: lower case, by code point, then the id.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.waiver_priority_order(p_league_id uuid)
RETURNS TABLE (team_id uuid, priority integer)
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH lg AS (
    SELECT l.id, l.draft_id, l.league_type, COALESCE(l.settings, '{}'::jsonb) AS settings,
           COALESCE(l.settings->>'standingsTiebreak', '') = 'record_game_diff_h2h' AS by_record
      FROM leagues l WHERE l.id = p_league_id
  ), played AS (
    SELECT m.home_team_id AS home, m.away_team_id AS away, m.winner_team_id AS winner,
           COALESCE(m.home_score, 0) - COALESCE(m.away_score, 0) AS kos,
           CASE WHEN g.n > 0 THEN g.diff
                -- An imported final score, used only when it agrees with the winner.
                WHEN r.s[1] <> r.s[2] AND m.winner_team_id = CASE WHEN r.s[1] > r.s[2] THEN m.home_team_id ELSE m.away_team_id END
                  THEN r.s[1]::integer - r.s[2]::integer
                ELSE COALESCE((m.winner_team_id = m.home_team_id)::integer - (m.winner_team_id = m.away_team_id)::integer, 0)
           END AS games
      FROM lg JOIN matches m ON m.league_id = lg.id
        -- Cross-conference matches are stored under conference A only.
        OR (lg.league_type = 'split_conference_b' AND m.notes LIKE '%Cross-conference%' AND m.league_id IN (
              SELECT a.id FROM leagues a WHERE a.draft_id = lg.draft_id AND a.league_type = 'split_conference_a'))
      CROSS JOIN LATERAL (
        SELECT COUNT(mg.winner_team_id) AS n,
               COUNT(*) FILTER (WHERE mg.winner_team_id = m.home_team_id)
                 - COUNT(*) FILTER (WHERE mg.winner_team_id = m.away_team_id) AS diff
          FROM match_games mg WHERE mg.match_id = m.id) g
      CROSS JOIN LATERAL (
        SELECT regexp_match(m.notes, '"reportedSeries"\s*:\s*\[\s*([0-3])\s*,\s*([0-3])\s*\]') AS s) r
     WHERE lg.by_record AND m.status = 'completed' AND COALESCE(m.notes, '') NOT LIKE '%bracketMatchId%'
  ), sides AS (
    SELECT home AS id, winner = home AS won, winner IS NULL AS drew, games, kos FROM played
    UNION ALL
    SELECT away, winner = away, winner IS NULL, -games, -kos FROM played
  ), record AS (
    SELECT id, COUNT(*) AS n, COUNT(*) FILTER (WHERE won) AS wins, COUNT(*) FILTER (WHERE drew) AS draws,
           SUM(games) AS games, SUM(kos) AS kos
      FROM sides GROUP BY id
  ), keyed AS (
    SELECT t.id, lower(COALESCE(t.name, '')) COLLATE "C" AS name, COALESCE(r.kos, 0) AS kos,
           CASE WHEN NOT lg.by_record THEN s.rank END AS shown,
           CASE WHEN lg.by_record THEN ARRAY[
                  ROUND(COALESCE((r.wins + r.draws * 0.5) / r.n, 0), 10), COALESCE(r.wins, 0),
                  COALESCE(r.wins + r.draws - r.n, 0), COALESCE(r.games, 0)]
                ELSE ARRAY[
                  COALESCE(s.wins, 0) * COALESCE((lg.settings->>'pointsPerWin')::integer, 3)
                    + COALESCE(s.draws, 0) * COALESCE((lg.settings->>'pointsPerDraw')::integer, 1),
                  COALESCE(s.points_for, 0) - COALESCE(s.points_against, 0),
                  COALESCE(s.wins, 0)]::numeric[] END AS level
      FROM lg
      JOIN league_teams lt ON lt.league_id = lg.id
      JOIN teams t ON t.id = lt.team_id AND t.draft_id = lg.draft_id
      LEFT JOIN record r ON r.id = t.id
      LEFT JOIN standings s ON s.team_id = t.id AND s.league_id = lg.id
  )
  SELECT k.id, ROW_NUMBER() OVER (ORDER BY k.level, h.net, k.kos, k.shown DESC NULLS FIRST, k.name DESC, k.id DESC)::integer
    FROM keyed k CROSS JOIN LATERAL (
      SELECT COALESCE(SUM(CASE WHEN p.winner = k.id THEN 1 ELSE -1 END), 0) AS net
        FROM played p JOIN keyed o ON o.level = k.level AND o.id <> k.id
         AND ((p.home = k.id AND p.away = o.id) OR (p.away = k.id AND p.home = o.id))
       WHERE p.winner IS NOT NULL) h;
$$;

-- ---------------------------------------------------------------------------
-- run_waiver_claims: every team's first claim in waiver_priority_order, then
-- every team's second, and so on. Cron (service role) or the commissioner.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.run_waiver_claims(p_league_id uuid, p_cutoff timestamptz DEFAULT NOW())
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller   TEXT := public.clerk_user_id();
  v_role     TEXT := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role';
  v_settings JSONB;
  v_claim    RECORD;
  v_done     UUID[] := '{}';
BEGIN
  -- One run per league at a time.
  SELECT COALESCE(settings, '{}'::jsonb) INTO v_settings FROM leagues WHERE id = p_league_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'League not found'; END IF;
  IF NOT (v_caller IS NULL AND COALESCE(v_role, 'service_role') = 'service_role')
     AND NOT public.is_league_commissioner(p_league_id, v_caller) THEN
    RAISE EXCEPTION 'Only the commissioner can run waivers' USING ERRCODE = '42501';
  END IF;
  -- Nothing is decided while claims are off or rosters are locked: claims keep waiting.
  IF v_settings->>'waiverPriority' IS DISTINCT FROM 'inverse_standings'
     OR COALESCE((v_settings->>'enableWaivers')::boolean, true) = false
     OR COALESCE((v_settings->>'rosterLocked')::boolean, false) THEN
    RETURN v_done;
  END IF;

  FOR v_claim IN
    SELECT c.*, r.priority,
           ROW_NUMBER() OVER (PARTITION BY c.team_id ORDER BY c.created_at, c.id) AS nth
      FROM waiver_claims c LEFT JOIN public.waiver_priority_order(p_league_id) r ON r.team_id = c.team_id
     WHERE c.league_id = p_league_id AND c.status = 'pending' AND c.created_at <= LEAST(p_cutoff, NOW())
     ORDER BY nth, r.priority NULLS LAST, c.created_at, c.id
  LOOP
    BEGIN
      -- The coach may have cancelled it since the list was read.
      PERFORM 1 FROM waiver_claims WHERE id = v_claim.id AND status = 'pending' FOR UPDATE;
      CONTINUE WHEN NOT FOUND;
      IF v_claim.priority IS NULL THEN RAISE EXCEPTION 'Team is not in this league'; END IF;
      PERFORM public.apply_waiver_claim_internal(
        p_league_id, v_claim.team_id, v_claim.claimed_pokemon_id, v_claim.claimed_pokemon_name,
        -- Read again: an earlier claim in this run may have dropped the same Pokemon.
        (SELECT dropped_pick_id FROM waiver_claims WHERE id = v_claim.id),
        v_claim.id, v_claim.created_at, v_claim.priority);
      v_done := v_done || v_claim.id;
    EXCEPTION
      -- A rule said no (RAISE) or the Pokemon went to someone else. Anything
      -- else (deadlock, timeout) aborts the run, which cron repeats.
      WHEN raise_exception OR unique_violation THEN
        UPDATE waiver_claims
           SET status = 'rejected', processed_at = NOW(), waiver_priority = v_claim.priority,
               notes = CASE WHEN SQLSTATE = '23505' THEN 'Pokemon is already on a roster in this draft' ELSE SQLERRM END
         WHERE id = v_claim.id;
    END;
  END LOOP;
  RETURN v_done;
END;
$$;

-- ---------------------------------------------------------------------------
-- draft_can_fill: can p_slots more Pokemon join a roster with these costs (p_have), for at
-- most p_limit points (NULL = no points), within the price caps, in a tiered draft the tier
-- slots, and with one Pokemon per group? p_costs / p_groups are the pool; a group is a
-- species whose formes exclude each other, or a single Pokemon.
--
-- Cheapest first is exact for cost ranges, overlapping ones too: a range that the cheapest
-- choice would overfill also holds the next cheapest one, so swapping them is always legal.
-- It ignores groups, so it can take two formes of one species. Only formes under different
-- limits matter (else the cheapest is always the better one); then no roster has both, and
-- the answer is yes if it is yes without the one or without the other.
-- shortcut: each such species doubles the work, use a DP if a pool ever has many of them at the limit.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.draft_can_fill(
  p_settings jsonb, p_have integer[], p_costs integer[], p_groups text[], p_slots integer, p_limit integer
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lo    INTEGER[];
  v_hi    INTEGER[];
  v_left  INTEGER[];
  v_need  INTEGER := p_slots;
  v_sum   BIGINT := 0;
  v_taken JSONB := '{}'; -- group -> the limits its chosen forme falls under
  v_item  RECORD;
  v_in    BOOLEAN[]; -- which limits it falls under
  v_group TEXT;
  v_under TEXT[];
BEGIN
  IF p_limit < 0 THEN RETURN false; END IF;
  IF v_need <= 0 THEN RETURN true; END IF;
  -- Only limits that can still stop something.
  SELECT array_agg(c.lo), array_agg(c.hi), array_agg(c.lim - u.used) INTO v_lo, v_hi, v_left
    FROM (
      SELECT lo, hi, lim FROM public.draft_price_caps(p_settings)
      UNION ALL
      SELECT t.lo, LEAD(t.lo) OVER (ORDER BY t.lo) - 1, t.lim
        FROM (SELECT COALESCE((e->>'minCost')::integer, 0) AS lo, (e->>'slotsPerTeam')::integer AS lim
                FROM jsonb_array_elements(COALESCE(p_settings #> '{tierConfig,tiers}', '[]'::jsonb)) e
               WHERE p_settings->>'scoringSystem' = 'tiered') t
    ) c CROSS JOIN LATERAL (
      SELECT COUNT(*)::integer AS used FROM unnest(p_have) x WHERE x >= c.lo AND (c.hi IS NULL OR x <= c.hi)
    ) u
   WHERE c.lim - u.used < p_slots;

  FOR v_item IN SELECT i.cost, i.grp FROM unnest(p_costs, p_groups) i(cost, grp) ORDER BY i.cost, i.grp LOOP
    v_in := ARRAY(SELECT v_item.cost >= r.lo AND (r.hi IS NULL OR v_item.cost <= r.hi)
                    FROM unnest(v_lo, v_hi) WITH ORDINALITY r(lo, hi, n) ORDER BY r.n);
    CONTINUE WHEN EXISTS (SELECT 1 FROM unnest(v_in, v_left) r(hit, room) WHERE r.hit AND r.room <= 0);
    IF v_taken ? v_item.grp THEN
      CONTINUE WHEN v_taken->v_item.grp ? v_in::text;
      IF v_group IS NULL THEN
        v_group := v_item.grp;
        v_under := ARRAY[v_taken->v_item.grp->>0, v_in::text];
      END IF;
    END IF;
    v_taken := jsonb_set(v_taken, ARRAY[v_item.grp], COALESCE(v_taken->v_item.grp, '[]') || to_jsonb(v_in::text));
    v_left := ARRAY(SELECT r.room - r.hit::integer FROM unnest(v_in, v_left) WITH ORDINALITY r(hit, room, n) ORDER BY r.n);
    v_sum := v_sum + v_item.cost;
    v_need := v_need - 1;
    EXIT WHEN v_need = 0;
  END LOOP;

  IF v_need > 0 OR v_sum > p_limit THEN RETURN false; END IF; -- not even with both formes
  IF v_group IS NULL THEN RETURN true; END IF;
  FOR i IN 1..2 LOOP
    IF (SELECT public.draft_can_fill(p_settings, p_have, array_agg(x.cost), array_agg(x.grp), p_slots, p_limit)
          FROM unnest(p_costs, p_groups) x(cost, grp)
         WHERE x.grp <> v_group
            OR ARRAY(SELECT x.cost >= r.lo AND (r.hi IS NULL OR x.cost <= r.hi)
                       FROM unnest(v_lo, v_hi) WITH ORDINALITY r(lo, hi, n) ORDER BY r.n)::text <> v_under[i]) THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;

-- ---------------------------------------------------------------------------
-- pick_strands_roster: the team can still fill its roster now, but not after this pick
-- (draft_can_fill, so points or tier slots, price caps and one forme per species). A roster
-- that cannot be filled any more strands nothing: the team takes what it can.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pick_strands_roster(
  p_draft_id uuid, p_team_id uuid, p_pokemon_id text, p_pokemon_name text, p_cost integer
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_have INTEGER[];
  v_slots INTEGER; -- open now, this pick included
  v_limit INTEGER; -- NULL = tiered, no points
  v_species JSONB;
  v_group TEXT;
  v_costs INTEGER[];
  v_groups TEXT[];
  v_later_costs INTEGER[];
  v_later_groups TEXT[];
BEGIN
  SELECT settings, custom_format_id INTO v_draft FROM public.drafts WHERE id = p_draft_id;
  v_have := ARRAY(SELECT cost FROM public.picks WHERE draft_id = p_draft_id AND team_id = p_team_id);
  v_slots := COALESCE((v_draft.settings->>'maxPokemonPerTeam')::INTEGER, (v_draft.settings->>'pokemonPerTeam')::INTEGER, 6) - cardinality(v_have);
  IF v_slots <= 1 THEN RETURN false; END IF;
  IF COALESCE(v_draft.settings->>'scoringSystem', '') <> 'tiered' THEN
    SELECT COALESCE(budget_remaining, 0) INTO v_limit FROM public.teams WHERE id = p_team_id;
  END IF;
  IF v_draft.settings #>> '{formePricing,mode}' = 'separate'
     AND v_draft.settings #> '{formePricing,exclusive}' IS DISTINCT FROM 'false'::JSONB THEN
    v_species := v_draft.settings #> '{formePricing,groups}';
  END IF;

  -- Custom pools have no ids here (draft_team_pick_options), only names.
  v_group := CASE WHEN v_draft.custom_format_id IS NULL THEN COALESCE('species ' || (v_species->>p_pokemon_id), 'id ' || p_pokemon_id)
    ELSE regexp_replace(lower(replace(replace(p_pokemon_name, '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g') END;
  SELECT array_agg(p.cost), array_agg(p.grp),
         array_agg(p.cost) FILTER (WHERE p.grp <> v_group), array_agg(p.grp) FILTER (WHERE p.grp <> v_group)
    INTO v_costs, v_groups, v_later_costs, v_later_groups
    FROM (
      SELECT o.cost, CASE WHEN v_draft.custom_format_id IS NULL THEN COALESCE('species ' || (v_species->>o.pokemon_id), 'id ' || o.pokemon_id)
        ELSE regexp_replace(lower(replace(replace(o.pokemon_name, '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g') END AS grp
        FROM public.draft_team_pick_options(p_draft_id, p_team_id) o
    ) p;
  RETURN public.draft_can_fill(v_draft.settings, v_have, v_costs, v_groups, v_slots, v_limit)
     AND NOT public.draft_can_fill(v_draft.settings, v_have || p_cost, v_later_costs, v_later_groups, v_slots - 1, v_limit - p_cost);
END;
$$;

-- ---------------------------------------------------------------------------
-- system_make_pick: 056 body + pick_strands_roster, so a queued Pokemon cannot leave the
-- team unable to fill its roster. The tick then tries the next one in the queue.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.system_make_pick(
  p_draft_id uuid, p_team_id uuid, p_pokemon_id text, p_pokemon_name text,
  p_cost integer, p_expected_turn integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_team RECORD;
  v_rule RECORD;
  v_current_team_id UUID;
  v_pick_id UUID;
  v_total_teams INTEGER;
  v_max_picks INTEGER;
  v_current_picks INTEGER;
  v_tier_picks INTEGER;
  v_reserve INTEGER;
  v_adv JSONB;
  v_cap_error TEXT;
BEGIN
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Draft not found'); END IF;
  IF v_draft.status <> 'active' THEN RETURN jsonb_build_object('success', false, 'error', 'Draft is not active'); END IF;
  IF v_draft.current_turn IS DISTINCT FROM p_expected_turn THEN RETURN jsonb_build_object('success', false, 'error', 'Turn has changed'); END IF;

  SELECT COUNT(*) INTO v_total_teams FROM public.teams WHERE draft_id = p_draft_id;
  v_current_team_id := public.get_current_team_id(p_draft_id, v_draft.current_turn, v_total_teams);
  IF v_current_team_id IS DISTINCT FROM p_team_id THEN RETURN jsonb_build_object('success', false, 'error', 'Not this team''s turn'); END IF;
  SELECT * INTO v_team FROM public.teams WHERE id = p_team_id FOR UPDATE;
  SELECT * INTO v_rule FROM public.resolve_draft_pick_rule(p_draft_id, p_pokemon_id, p_pokemon_name, p_cost);
  IF NOT FOUND OR v_rule.source_cost IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Pokemon is not in this draft pool'); END IF;
  IF v_rule.is_tiered AND v_rule.tier_name IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Pokemon does not match a configured tier'); END IF;
  IF NOT v_rule.is_tiered AND v_team.budget_remaining < v_rule.source_cost THEN RETURN jsonb_build_object('success', false, 'error', 'Insufficient budget'); END IF;

  v_max_picks := COALESCE((v_draft.settings->>'maxPokemonPerTeam')::INTEGER, (v_draft.settings->>'pokemonPerTeam')::INTEGER, 6);
  SELECT COUNT(*) INTO v_current_picks FROM public.picks WHERE draft_id = p_draft_id AND team_id = p_team_id;
  IF v_current_picks >= v_max_picks THEN RETURN jsonb_build_object('success', false, 'error', 'Maximum picks reached'); END IF;

  -- Same reserve as make_draft_pick, so an auto-pick cannot strand the team.
  IF NOT v_rule.is_tiered AND v_max_picks - v_current_picks > 1 THEN
    v_reserve := CASE
      WHEN EXISTS (SELECT 1 FROM public.pokemon_tiers WHERE draft_id = p_draft_id AND is_legal AND cost <= 0)
        OR EXISTS (SELECT 1 FROM public.custom_formats f, LATERAL jsonb_each_text(f.pokemon_pricing::JSONB) e
                   WHERE f.id = v_draft.custom_format_id AND e.value ~ '^-?[0-9]+$' AND e.value::INTEGER <= 0
                     AND (COALESCE(jsonb_typeof(v_draft.settings->'customPoolKeys'), '') <> 'array' OR (v_draft.settings->'customPoolKeys') ? e.key))
      THEN 0 ELSE v_max_picks - v_current_picks - 1 END;
    IF v_team.budget_remaining - v_rule.source_cost < v_reserve THEN
      RETURN jsonb_build_object('success', false, 'error', format('Budget reserve: keep at least %s points for your remaining slots', v_reserve));
    END IF;
  END IF;

  IF v_rule.is_tiered AND v_rule.tier_cap IS NOT NULL THEN
    SELECT COUNT(*) INTO v_tier_picks FROM public.picks WHERE draft_id = p_draft_id AND team_id = p_team_id AND upper(tier_name) = v_rule.tier_name;
    IF v_tier_picks >= v_rule.tier_cap THEN RETURN jsonb_build_object('success', false, 'error', 'Tier cap reached', 'tierName', v_rule.tier_name); END IF;
  END IF;
  v_cap_error := public.draft_price_cap_error(v_draft.settings,
    ARRAY(SELECT pk.cost FROM public.picks pk WHERE pk.draft_id = p_draft_id AND pk.team_id = p_team_id), v_rule.source_cost);
  IF v_cap_error IS NOT NULL THEN RETURN jsonb_build_object('success', false, 'error', v_cap_error); END IF;
  IF EXISTS (SELECT 1 FROM public.picks WHERE draft_id = p_draft_id AND pokemon_id = p_pokemon_id) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Pokemon already drafted in this draft');
  END IF;
  IF public.pick_strands_roster(p_draft_id, p_team_id, p_pokemon_id, p_pokemon_name, v_rule.source_cost) THEN
    RETURN jsonb_build_object('success', false, 'error', 'The rest of the roster could not be filled after this pick');
  END IF;

  INSERT INTO public.picks (draft_id, team_id, pokemon_id, pokemon_name, cost, tier_name, pick_order, round)
  VALUES (p_draft_id, p_team_id, p_pokemon_id, p_pokemon_name, v_rule.source_cost, v_rule.tier_name, v_draft.current_turn, COALESCE(v_draft.current_round, 1))
  RETURNING id INTO v_pick_id;
  IF NOT v_rule.is_tiered THEN
    UPDATE public.teams SET budget_remaining = budget_remaining - v_rule.source_cost, updated_at = NOW() WHERE id = p_team_id;
  END IF;
  UPDATE public.teams SET timeout_penalty_pending = false WHERE id = p_team_id AND timeout_penalty_pending;

  v_adv := public.draft_advance_turn_internal(p_draft_id);
  RETURN jsonb_build_object('success', true, 'pickId', v_pick_id,
    'newTurn', (v_adv->>'newTurn')::INTEGER, 'nextTurn', (v_adv->>'newTurn')::INTEGER,
    'tierName', v_rule.tier_name, 'isComplete', COALESCE((v_adv->>'isComplete')::BOOLEAN, false));
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('success', false, 'error', 'Pokemon already drafted in this draft');
END;
$$;

-- ---------------------------------------------------------------------------
-- system_autopick_best: like system_autopick_cheapest, but takes the most
-- expensive legal Pokemon after which the rest of the roster can still be filled
-- (draft_can_fill). When there is none, the cheapest one; in a tiered draft, which has no
-- points to save, the most expensive one.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.system_autopick_best(
  p_draft_id uuid, p_expected_turn integer, p_candidates jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_draft RECORD;
  v_total_teams INTEGER;
  v_team_id UUID;
  v_budget INTEGER;
  v_later_slots INTEGER;
  v_tiered BOOLEAN;
  v_have INTEGER[];
  v_species JSONB;
  v_candidates JSONB := '[]'::JSONB;
  v_cand RECORD;
  v_result JSONB;
BEGIN
  SELECT * INTO v_draft FROM public.drafts WHERE id = p_draft_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('success', false, 'error', 'Draft not found'); END IF;
  IF v_draft.status <> 'active' THEN RETURN jsonb_build_object('success', false, 'error', 'Draft is not active'); END IF;
  IF v_draft.current_turn IS DISTINCT FROM p_expected_turn THEN
    RETURN jsonb_build_object('success', false, 'error', 'Turn has changed', 'currentTurn', v_draft.current_turn);
  END IF;

  SELECT COUNT(*) INTO v_total_teams FROM public.teams WHERE draft_id = p_draft_id;
  IF v_total_teams = 0 THEN RETURN jsonb_build_object('success', false, 'error', 'No teams in draft'); END IF;
  v_team_id := public.get_current_team_id(p_draft_id, v_draft.current_turn, v_total_teams);
  IF v_team_id IS NULL THEN RETURN jsonb_build_object('success', false, 'error', 'Could not determine current team'); END IF;

  IF v_draft.custom_format_id IS NOT NULL THEN
    IF p_candidates IS NULL OR jsonb_typeof(p_candidates) <> 'array' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Custom pool auto-pick needs resolved candidates');
    END IF;
    v_candidates := p_candidates;
  END IF;

  SELECT COALESCE(budget_remaining, 0) INTO v_budget FROM public.teams WHERE id = v_team_id;
  v_tiered := COALESCE(v_draft.settings->>'scoringSystem', '') = 'tiered';
  v_have := ARRAY(SELECT cost FROM public.picks WHERE draft_id = p_draft_id AND team_id = v_team_id);
  v_later_slots := GREATEST(0, COALESCE((v_draft.settings->>'maxPokemonPerTeam')::INTEGER,
                                        (v_draft.settings->>'pokemonPerTeam')::INTEGER, 6) - cardinality(v_have) - 1);
  -- Draft id -> species, when one forme per species is allowed (picks_forme_exclusivity, 062).
  IF v_draft.settings #>> '{formePricing,mode}' = 'separate'
     AND v_draft.settings #> '{formePricing,exclusive}' IS DISTINCT FROM 'false'::JSONB THEN
    v_species := v_draft.settings #> '{formePricing,groups}';
  END IF;

  FOR v_cand IN
    WITH cand AS (
      SELECT DISTINCT ON (k) c.id, c.name,
        regexp_replace(lower(replace(replace(COALESCE(c.key, c.name), '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g') AS k
      FROM jsonb_to_recordset(v_candidates) AS c(key text, id text, name text)
      WHERE c.id IS NOT NULL AND c.name IS NOT NULL
      ORDER BY k, c.id
    ), legal AS (
      SELECT COALESCE(cand.id, o.pokemon_id) AS pid,
             COALESCE(cand.name, o.pokemon_name) AS pname,
             o.cost AS pcost,
             v_species->>o.pokemon_id AS species
      FROM public.draft_team_pick_options(p_draft_id, v_team_id) o
      LEFT JOIN cand
        ON cand.k = regexp_replace(lower(replace(replace(o.pokemon_name, '♀', 'f'), '♂', 'm')), '[^a-z0-9]+', '', 'g')
      WHERE (v_draft.custom_format_id IS NULL OR cand.id IS NOT NULL)
        AND COALESCE(cand.id, o.pokemon_id) IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.picks pk
          WHERE pk.draft_id = p_draft_id AND pk.pokemon_id = COALESCE(cand.id, o.pokemon_id)
        )
    ), pool AS (
      SELECT l.*, COALESCE('species ' || l.species, 'id ' || l.pid) AS grp FROM legal l
    ), best AS (
      -- Most expensive first, stopping at the first that fits. Pokemon without formes leave
      -- the same choices at the same cost: ask once per cost.
      SELECT k.pcost, k.species
        FROM (SELECT p.pcost, p.species, MIN(p.grp) AS grp FROM pool p GROUP BY p.pcost, p.species
               ORDER BY p.pcost DESC, MIN(p.pname)) k
        CROSS JOIN LATERAL (SELECT array_agg(p.pcost) AS costs, array_agg(p.grp) AS grps FROM pool p WHERE p.grp <> k.grp) r
       WHERE public.draft_can_fill(v_draft.settings, v_have || k.pcost, r.costs, r.grps, v_later_slots,
               CASE WHEN NOT v_tiered THEN v_budget - k.pcost END)
       LIMIT 1
    )
    SELECT p.pid, p.pname, p.pcost FROM pool p
      LEFT JOIN best b ON b.pcost = p.pcost AND b.species IS NOT DISTINCT FROM p.species
    ORDER BY (b.pcost IS NOT NULL) DESC, CASE WHEN v_tiered THEN -p.pcost ELSE p.pcost END, p.pname, p.pid
  LOOP
    -- system_make_pick re-checks every rule; a refusal just tries the next one.
    v_result := public.system_make_pick(p_draft_id, v_team_id, v_cand.pid, v_cand.pname, v_cand.pcost, p_expected_turn);
    IF COALESCE((v_result->>'success')::BOOLEAN, false) THEN
      RETURN v_result || jsonb_build_object('picked', true, 'teamId', v_team_id,
        'pokemonId', v_cand.pid, 'pokemonName', v_cand.pname, 'cost', v_cand.pcost);
    END IF;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'picked', false, 'teamId', v_team_id, 'reason', 'No legal pick available');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.is_league_team(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_league_team(uuid, uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.counter_trade(uuid, text[], text[], integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.counter_trade(uuid, text[], text[], integer, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.draft_price_caps(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.roster_price_cap_error(jsonb, integer[], integer[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.draft_can_fill(jsonb, integer[], integer[], text[], integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pick_strands_roster(uuid, uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.system_make_pick(uuid, uuid, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_make_pick(uuid, uuid, text, text, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.resolve_draft_pick_rule(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_draft_pick_rule(uuid, text, text, integer) TO service_role;
REVOKE ALL ON FUNCTION public.system_save_draft_prices(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_save_draft_prices(uuid, jsonb, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.trade_veto_hours(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trade_veto_hours(jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.trade_deadline_passed(jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trade_deadline_passed(jsonb, integer) TO service_role;
REVOKE EXECUTE ON FUNCTION public.is_league_commissioner(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_league_commissioner(uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.league_time_zone(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trade_closed_reason(uuid, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trades_check_open() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.draft_tier_of(jsonb, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.cancel_trade(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_trade(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.approve_trade(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_trade(uuid, boolean, text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.waiver_priority_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.waiver_priority_order(uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.respond_to_trade(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_to_trade(uuid, text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.system_waiver_leagues(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_waiver_leagues(uuid, integer) TO service_role;
REVOKE EXECUTE ON FUNCTION public.league_moves_ready() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.league_moves_ready() TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.apply_trade_internal(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_trade_internal(uuid, uuid, uuid, text[], text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trade_is_due(public.trades, jsonb, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.execute_trade(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.execute_trade(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.system_settle_due_trades() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_settle_due_trades() TO service_role;
REVOKE ALL ON FUNCTION public.apply_waiver_claim_internal(uuid, uuid, text, text, uuid, uuid, timestamptz, integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.process_waiver_claim(uuid, uuid, text, text, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.process_waiver_claim(uuid, uuid, text, text, integer, uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.waiver_claims_stamp() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.waiver_claims_limit() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.run_waiver_claims(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.run_waiver_claims(uuid, timestamptz) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.system_autopick_best(uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.system_autopick_best(uuid, integer, jsonb) TO service_role;

INSERT INTO public._migrations (name, description, rollback_sql)
SELECT
  '066_trade_review_waiver_run_best_autopick',
  'is_league_commissioner is the one commissioner test (settings.commissionerId, else the draft host); offers, counters and acceptances are refused while trades are closed, the Sunday lock included; accepting without review and approving complete the trade in the same transaction, checking league membership (league_teams), points or tier slots, price caps and roster size on both teams, which every new offer and counter must pass too (check_trade_internal); counter_trade closes an offer and sends the new one in one transaction; settings.tradeVetoHours holds it, trades.veto_ends_at keeps the review it was accepted under when settings change, approve_trade refuses a veto after that window (trade_is_due), system_settle_due_trades (cron) completes what waits for nothing, and execute_trade applies the same conditions to every caller, the commissioner included; each side of a trade gives at least one Pokemon; waiver_claims RLS keeps pending claims private, lets owners delete pending ones only and takes new ones only while weekly claims are on; run_waiver_claims processes claims in waiver_priority_order (standings reversed) when settings.waiverPriority = inverse_standings; resolve_draft_pick_rule refuses a custom pool id sent with another Pokemon''s name (pokemon_catalogue), for picks, nominations and claims; system_make_pick refuses a pick that leaves a fillable roster unfillable (pick_strands_roster); system_save_draft_prices saves an older draft''s prices and forme groups under the draft lock; a claim is priced by the draft only, never by the client, and cannot take back the Pokemon it drops; system_autopick_best takes the best Pokemon on a timeout that leaves a roster the team can still fill under its points or tier slots, price caps and one forme per species; trades can be deleted only while proposed; claims lock the draft for pick_order; waiver_claims_limit holds a team to 10 pending claims, one per Pokemon.',
  'Re-apply resolve_draft_pick_rule from 20261029120000 and system_make_pick from 20261201120000, then respond_to_trade, cancel_trade, execute_trade, trades_insert and trade_approvals_insert from 20261124150100, trades_delete_proposer_or_commish from 20260510184131, approve_trade from 20260824120000, waiver_claims_select_in_league and waiver_claims_delete_owner from 20260510184131, waiver_claims_insert_owner from 20261124151000 and process_waiver_claim from 20261124150200 (is_league_commissioner can stay); DROP TRIGGER waiver_claims_stamp ON public.waiver_claims; DROP TRIGGER waiver_claims_limit ON public.waiver_claims; DROP TRIGGER trades_check_open ON public.trades; DROP FUNCTION counter_trade(uuid, text[], text[], integer, text), waiver_claims_stamp(), waiver_claims_limit(), trades_check_open(), trade_closed_reason(uuid, boolean, timestamptz), league_time_zone(jsonb, jsonb), draft_tier_of(jsonb, integer, text), waiver_priority_order(uuid), league_moves_ready(), system_waiver_leagues(uuid, integer), system_settle_due_trades(), apply_trade_internal(uuid), check_trade_internal(uuid, uuid, uuid, text[], text[]), trade_is_due(public.trades, jsonb, integer), run_waiver_claims(uuid, timestamptz), apply_waiver_claim_internal(uuid, uuid, text, text, uuid, uuid, timestamptz, integer), system_autopick_best(uuid, integer, jsonb), pick_strands_roster(uuid, uuid, text, text, integer), system_save_draft_prices(uuid, jsonb, jsonb), trade_veto_hours(jsonb), trade_deadline_passed(jsonb, integer), draft_can_fill(jsonb, integer[], integer[], text[], integer, integer), roster_price_cap_error(jsonb, integer[], integer[]), draft_price_caps(jsonb), is_league_team(uuid, uuid); DROP TABLE public.pokemon_catalogue; ALTER TABLE public.trades DROP COLUMN veto_ends_at;'
WHERE NOT EXISTS (SELECT 1 FROM public._migrations WHERE name = '066_trade_review_waiver_run_best_autopick');
