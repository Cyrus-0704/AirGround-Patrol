import unreal as u
L=u.get_editor_subsystem(u.LevelEditorSubsystem)
A=u.get_editor_subsystem(u.EditorActorSubsystem)
assert L.load_level('/Game/Maps/LinxunValley')
assets=[a for a in A.get_all_level_actors() if a.get_actor_label().startswith('Habitat_')]
assert len(assets)==18
count=0
for a in assets:
 c=a.get_component_by_class(u.HierarchicalInstancedStaticMeshComponent)
 assert c.static_mesh and c.get_instance_count()>0
 print('HABITAT',a.get_actor_label(),c.get_instance_count(),a.root_component.mobility,c.mobility)
 count+=c.get_instance_count()
print('TOTAL',count)
assert count == 75070
